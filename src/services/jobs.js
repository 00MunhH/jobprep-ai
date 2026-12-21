import { getJob, listJobs, insertJob, jobToText, sj } from '../db.js';
import { SYSTEM_COACH } from '../ai/llm.js';
import { extractSkills, matchSkills, normalizeSkills } from '../ai/skills.js';
import { cosine } from '../rag/embed.js';
import { getProfile, httpError } from './documents.js';
import { assertPublicUrl, fetchPostingText } from './fetch-job.js';

export const ROLES = ['백엔드', '프론트엔드', '풀스택', '데이터 엔지니어', 'AI/ML', 'DevOps/클라우드', '모바일'];
export const LOCATIONS = ['서울', '경기', '인천', '부산', '대전', '대구', '광주', '원격'];

export function careerMatches(jobLevel, pref) {
  if (!pref || pref === '무관') return true;
  return jobLevel.includes(pref) || jobLevel.includes('무관');
}
export function locationMatches(jobLoc, locs) {
  if (!locs?.length) return true;
  return locs.some((l) => jobLoc.includes(l) || (l === '원격' && /재택|원격|리모트/.test(jobLoc)));
}
export function roleMatches(jobRole, roles) {
  if (!roles?.length) return true;
  return roles.some((r) => jobRole === r || jobRole.includes(r) || (r === '백엔드' && jobRole === '풀스택') || (r === '프론트엔드' && jobRole === '풀스택'));
}

/**
 * 공고 요구 스킬(기술스택 + 요건 텍스트에서 추출).
 * have(보유 스킬)를 주면 "Java 또는 Kotlin", "MySQL/PostgreSQL" 같은 택1 요건에서
 * 이미 하나를 보유한 경우 나머지를 요구 목록에서 제외한다.
 */
export function jobSkills(job, have = null) {
  let need = normalizeSkills([...job.tech_stack, ...extractSkills(job.requirements.join(' '))]);
  const preferred = normalizeSkills(extractSkills(job.preferred.join(' '))).filter((s) => !need.includes(s));
  if (have) {
    const H = new Set(normalizeSkills(have));
    const drop = new Set();
    for (const req of job.requirements) {
      if (!/또는|혹은|\bor\b|\/|중\s*하나/i.test(req)) continue;
      const group = extractSkills(req);
      if (group.length >= 2 && group.some((s) => H.has(s))) group.filter((s) => !H.has(s)).forEach((s) => drop.add(s));
    }
    need = need.filter((s) => !drop.has(s));
  }
  return { need, preferred };
}

/** FR-1.1 / FR-1.2 공고 조회 + 의미검색 */
export async function searchJobs(ctx, { role, career, location, q, semantic } = {}) {
  let jobs = listJobs(ctx.db).filter((j) =>
    (!role || roleMatches(j.job_role, [role])) &&
    (!career || careerMatches(j.career_level, career)) &&
    (!location || locationMatches(j.location, [location])));
  if (q && semantic) {
    const hits = await ctx.store.search(q, { types: ['job'], k: 100 });
    const scoreById = new Map(hits.map((h) => [h.owner_id, h.score]));
    jobs = jobs.map((j) => ({ ...j, semantic_score: scoreById.get(j.id) ?? 0 }))
      .sort((a, b) => b.semantic_score - a.semantic_score);
  } else if (q) {
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    jobs = jobs.filter((j) => terms.every((t) => jobToText(j).toLowerCase().includes(t)));
  }
  return jobs.map(slimJob);
}

export function slimJob(j) {
  return {
    id: j.id, company: j.company, industry: j.industry, title: j.title, job_role: j.job_role,
    career_level: j.career_level, location: j.location, employment_type: j.employment_type,
    tech_stack: j.tech_stack, deadline: j.deadline, source: j.source, semantic_score: j.semantic_score,
    source_url: j.source_url || null, source_checked_at: j.source_checked_at || null,
  };
}

/** FR-1.3 AI 요약 (캐시) */
export async function summarizeJob(ctx, id, { refresh = false } = {}) {
  const job = getJob(ctx.db, id);
  if (!job) throw httpError(404, '공고를 찾을 수 없습니다.');
  if (job.summary && !refresh) return { ...job.summary, cached: true };
  const { data, mode } = await ctx.llm.json({
    feature: 'job_summary',
    system: SYSTEM_COACH,
    maxTokens: 600,
    prompt: `다음 채용공고를 구직자 관점에서 요약하세요.
JSON: {"summary":["3줄 요약 각 1문장"],"key_requirements":["핵심 요건 3~5개"],"difficulty":"하|중|상","tips":"지원 시 한 줄 팁"}

공고:
${jobToText(job)}`,
    validate: (o) => Array.isArray(o?.summary),
    mock: () => mockSummary(job),
  });
  const out = { ...data, mode };
  ctx.db.prepare('UPDATE job_postings SET summary_json=? WHERE id=?').run(sj(out), id);
  return { ...out, cached: false };
}

function mockSummary(job) {
  const { need } = jobSkills(job);
  return {
    summary: [
      `${job.company}에서 ${job.job_role} ${job.career_level} 포지션(${job.location})을 채용합니다.`,
      `주요 업무: ${job.description.split(/[.\n]/)[0].trim()}.`,
      `핵심 기술은 ${need.slice(0, 4).join(', ') || '공고 참조'}이며 마감은 ${job.deadline || '상시'}입니다.`,
    ],
    key_requirements: job.requirements.slice(0, 4),
    difficulty: job.career_level.includes('경력') ? '상' : need.length > 5 ? '중' : '하',
    tips: `${need[0] || '핵심 기술'} 관련 프로젝트 경험을 수치와 함께 강조하세요.`,
  };
}

/** FR-1.5 공고 적합도 */
export async function jobFit(ctx, id) {
  const job = getJob(ctx.db, id);
  if (!job) throw httpError(404, '공고를 찾을 수 없습니다.');
  const profile = getProfile(ctx);
  const have = [...profile.skills, ...profile.interests];
  const { need, preferred } = jobSkills(job, have);
  const m = matchSkills(have, need, preferred);
  let semantic = 0;
  if (profile.hasDocuments) {
    const pv = await profileVector(ctx, profile);
    const jv = await ctx.store.ownerVector('job', id);
    semantic = Math.max(0, cosine(pv, jv));
  }
  return { job_id: id, skill_score: +m.score.toFixed(3), semantic_score: +semantic.toFixed(3),
    score: +(0.55 * m.score + 0.45 * normalizeSemantic(semantic, ctx.embedder.model)).toFixed(3),
    matched: m.matched, missing: m.missing, preferred_matched: m.prefMatched, hasDocuments: profile.hasDocuments };
}

/** 이력서+포트폴리오 청크 평균 벡터 */
export async function profileVector(ctx, profile) {
  const vs = [];
  for (const id of profile.documentIds) {
    const kind = ctx.db.prepare('SELECT kind FROM documents WHERE id=?').get(id)?.kind;
    const v = await ctx.store.ownerVector(kind, id);
    if (v) vs.push(v);
  }
  if (!vs.length) return null;
  const out = new Array(vs[0].length).fill(0);
  vs.forEach((v) => v.forEach((x, i) => { out[i] += x; }));
  return out;
}

/**
 * 임베딩 모델별 코사인 분포 차이를 0~1로 보정.
 * Titan v2(이력서 전체 vs 공고) 실측 0.20~0.35 → 0.05~0.40 구간을 0~1로, Mock 해시 임베딩은 0.05~0.60 구간.
 */
export function normalizeSemantic(c, model = 'mock') {
  const [lo, hi] = /titan/i.test(model) ? [0.05, 0.40] : [0.05, 0.60];
  return Math.max(0, Math.min(1, (c - lo) / (hi - lo)));
}

/**
 * FR-1.4 공고 원문 → AI 구조화 → 저장
 * FR-1.6 url만 주면 페이지를 읽어 본문을 뽑는다. text와 url을 함께 주면 text를 쓰고 url은 원본 링크로만 저장한다.
 * 같은 원본 링크가 이미 있으면 새로 만들지 않고 기존 공고를 돌려준다.
 */
export async function importJob(ctx, { text, source_url, url, fetchImpl }) {
  const link = (url || source_url || '').trim() || null;
  if (link) {
    const u = await assertPublicUrl(link);
    const dup = ctx.db.prepare('SELECT id FROM job_postings WHERE source_url=?').get(u.href);
    if (dup) return { ...getJob(ctx.db, dup.id), duplicate: true };
  }
  let fetched = null;
  if ((!text || !text.trim()) && link) fetched = await fetchPostingText(link, { fetchImpl });
  text = fetched?.text ?? text;
  if (!text || text.trim().length < 30) throw httpError(400, '공고 원문이 너무 짧습니다(30자 이상).');
  const { data, mode } = await ctx.llm.json({
    feature: 'job_import',
    system: SYSTEM_COACH,
    maxTokens: 1500,
    temperature: 0,
    prompt: `다음 채용공고 원문에서 정보를 추출해 JSON으로만 답하세요. 원문에 없는 값은 빈 문자열/빈 배열.
job_role은 [${ROLES.join(', ')}] 중 하나, career_level은 "신입" | "경력" | "신입/경력" | "무관",
location은 "서울 강남구"처럼 시/도로 시작, deadline은 YYYY-MM-DD.
JSON: {"company":"","title":"","job_role":"","career_level":"","location":"","employment_type":"정규직",
"description":"주요 업무 2~3문장","requirements":[""],"preferred":[""],"tech_stack":[""],"documents":[""],"deadline":"",
"industry":""}

원문:
"""
${text.slice(0, 10000)}
"""`,
    validate: (o) => o && o.company && o.title,
    mock: () => mockImport(text),
  });
  const job = {
    ...data,
    job_role: ROLES.includes(data.job_role) ? data.job_role : guessRole(text),
    career_level: data.career_level || '무관',
    location: data.location || '미정',
    tech_stack: normalizeSkills(data.tech_stack || []),
    source: link ? (fetched ? 'url' : 'import') : 'import',
    source_url: link ? new URL(link).href : null,
    source_checked_at: link ? new Date().toISOString().slice(0, 10) : null,
  };
  const id = insertJob(ctx.db, job);
  await ctx.store.index('job', id, jobToText(getJob(ctx.db, id)), { chunk: false });
  return { ...getJob(ctx.db, id), mode, fetch_method: fetched?.method || null };
}

export function guessRole(t) {
  const s = t.toLowerCase();
  if (/데이터\s?엔지니어|data engineer|airflow|spark|파이프라인/.test(s)) return '데이터 엔지니어';
  if (/머신러닝|딥러닝|ai\s?엔지니어|ml\s|llm|모델/.test(s)) return 'AI/ML';
  if (/devops|sre|인프라|클라우드 엔지니어|플랫폼 엔지니어/.test(s)) return 'DevOps/클라우드';
  if (/ios|android|안드로이드|flutter|모바일/.test(s)) return '모바일';
  if (/풀스택|full\s?stack/.test(s)) return '풀스택';
  if (/프론트|frontend|front-end|react|vue/.test(s)) return '프론트엔드';
  return '백엔드';
}

export function mockImport(text) {
  const t = text.replace(/\r\n/g, '\n');
  const lines = t.split('\n').map((l) => l.trim()).filter(Boolean);
  const field = (re) => (t.match(re) || [])[1]?.trim() || '';
  const section = (re) => {
    const out = [];
    let on = false;
    for (const l of lines) {
      const bare = l.replace(/^[\[#■●▶【\s]+/, '');
      const isHeader = /^(\[|#|■|●|▶|【)/.test(l) || /[:：]$/.test(l) ||
        (bare.length < 20 && /^(자격\s*요건|우대\s*사항|주요\s*업무|담당\s*업무|제출\s*서류|전형\s*절차|근무\s*조건|기술\s*스택|복지)/.test(bare));
      if (isHeader) { on = re.test(l); continue; }
      if (/^(※|접수|마감)|마감\s*[:：]/.test(l)) { on = false; continue; }
      if (on) out.push(l.replace(/^[-*•·]\s*/, ''));
    }
    return out;
  };
  const company = field(/(?:회사명|기업명|회사)\s*[:：]\s*(.+)/) || lines[0].replace(/[\[\]]/g, '').split(/\s[-|]\s/)[0];
  const title = field(/(?:포지션|모집\s*분야|공고명|직무)\s*[:：]\s*(.+)/) || lines.find((l) => /채용|모집|개발자|엔지니어/.test(l)) || lines[1] || '';
  const career = /신입\s*[\/·및]\s*경력|경력\s*[\/·및]\s*신입/.test(t) ? '신입/경력' : /신입/.test(t) ? '신입' : /경력/.test(t) ? '경력' : '무관';
  const loc = field(/(?:근무지|근무\s*위치|근무\s*지역|위치)\s*[:：]\s*(.+)/) || (LOCATIONS.find((l) => t.includes(l)) ?? '미정');
  const deadline = (t.match(/(20\d{2})[.\-/년]\s*(\d{1,2})[.\-/월]\s*(\d{1,2})/) || []);
  return {
    company: company.slice(0, 60),
    title: title.slice(0, 100),
    job_role: guessRole(t),
    career_level: career,
    location: loc,
    employment_type: /계약직/.test(t) ? '계약직' : /인턴/.test(t) ? '인턴' : '정규직',
    description: section(/주요\s*업무|담당\s*업무/).slice(0, 3).join(' ') || lines.slice(1, 3).join(' '),
    requirements: section(/자격\s*요건|필수/),
    preferred: section(/우대/),
    tech_stack: extractSkills(t),
    documents: section(/제출\s*서류/),
    deadline: deadline.length ? `${deadline[1]}-${deadline[2].padStart(2, '0')}-${deadline[3].padStart(2, '0')}` : '',
    industry: '',
  };
}
