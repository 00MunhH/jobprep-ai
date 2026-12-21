import { getJob, pj, sj, jobToText } from '../db.js';
import { SYSTEM_COACH } from '../ai/llm.js';
import { matchSkills } from '../ai/skills.js';
import { buildContext, dedupeHits } from '../rag/store.js';
import { getProfile, httpError } from './documents.js';
import { jobSkills, slimJob } from './jobs.js';
import { CURRICULUM } from './banks.js';
import { uid, searchMyDocs } from './scope.js';

// ---------- Targets (사용자별) ----------
export function createTarget(ctx, jobId) {
  const job = getJob(ctx.db, jobId);
  if (!job) throw httpError(404, '공고를 찾을 수 없습니다.');
  ctx.db.prepare('INSERT OR IGNORE INTO targets(user_id, job_id) VALUES (?, ?)').run(uid(ctx), jobId);
  return getTarget(ctx, ctx.db.prepare('SELECT id FROM targets WHERE user_id=? AND job_id=?').get(uid(ctx), jobId).id);
}

export function getTarget(ctx, id) {
  const t = ctx.db.prepare('SELECT * FROM targets WHERE id=? AND user_id=?').get(id, uid(ctx));
  if (!t) return null;
  const job = getJob(ctx.db, t.job_id);
  const prep = ctx.db.prepare('SELECT id, created_at, mode, resume_id FROM prep_packages WHERE target_id=? ORDER BY id DESC LIMIT 1').get(id);
  return { ...t, job: slimJob(job), has_prep: !!prep, prep_created_at: prep?.created_at || null, prep_resume_id: prep?.resume_id ?? null };
}

export function listTargets(ctx) {
  return ctx.db.prepare('SELECT id FROM targets WHERE user_id=? ORDER BY id DESC').all(uid(ctx)).map((r) => getTarget(ctx, r.id));
}

export function deleteTarget(ctx, id) {
  return ctx.db.prepare('DELETE FROM targets WHERE id=? AND user_id=?').run(id, uid(ctx)).changes > 0;
}

/** 다른 사용자의 목표에는 접근할 수 없다 (404) */
export function requireTarget(ctx, id) {
  const t = ctx.db.prepare('SELECT * FROM targets WHERE id=? AND user_id=?').get(id, uid(ctx));
  if (!t) throw httpError(404, '목표를 찾을 수 없습니다.');
  return { target: t, job: getJob(ctx.db, t.job_id) };
}

// ---------- 준비 패키지 (RAG) ----------
const PREP_SCHEMA = `{
  "documents": [{"name": "이력서", "required": true, "tips": "이 공고에 맞춘 작성 팁"}],
  "skill_gap": [{"skill": "Kubernetes", "status": "보유|부족|보완", "priority": "상|중|하", "reason": "공고와의 연관성"}],
  "roadmap": [{"week": 1, "theme": "주제", "tasks": ["구체 과제"]}],
  "resume_revisions": [{"section": "프로젝트", "original": "근거 원문 그대로", "revised": "공고 키워드·성과 중심 수정안", "reason": "수정 이유", "source": "S1"}],
  "cover_letter": "마크다운 자기소개서 초안(지원동기/직무역량/입사후포부, 800~1200자)",
  "used_sources": ["S1", "S2"]
}`;

/** FR-4.2~4.5 준비 패키지 생성 */
export async function generatePrep(ctx, targetId) {
  const { job } = requireTarget(ctx, targetId);
  const profile = getProfile(ctx);
  const { need, preferred } = jobSkills(job, profile.skills);
  const gap = matchSkills(profile.skills, need, preferred);

  // RAG 검색: (1) 공고 요건별 이력서/포트폴리오 근거 (2) 지식베이스
  let hits = [];
  if (profile.hasDocuments) {
    for (const req of [job.title + ' ' + job.description, ...job.requirements.slice(0, 5)]) {
      hits.push(...await searchMyDocs(ctx, req, 2));
    }
  }
  hits = dedupeHits(hits).sort((a, b) => b.score - a.score).slice(0, 7);
  const kHits = await ctx.store.search(`${job.job_role} 서류 준비 이력서 수정 자기소개서 작성 방법`, { types: ['knowledge'], k: 3 });
  const ctxBlock = buildContext([...hits, ...kHits], labeler(ctx));
  // 수정 대상 문장을 규칙으로 먼저 골라 LLM에 지정 → 섹션 통째 복사·사소한 수정 방지
  const revLines = pickRevisionLines(hits, ctxBlock.sources, need);

  const { data, mode } = await ctx.llm.json({
    feature: 'prep_package',
    system: SYSTEM_COACH,
    maxTokens: 4000,
    temperature: 0.3,
    prompt: `목표 공고에 지원하기 위한 "준비 패키지"를 만드세요.
- documents: 이 공고 지원에 필요한 서류(공고 명시 + 일반적으로 필요한 것), 필수 여부와 맞춤 팁
- skill_gap: 아래 [규칙 기반 갭]을 근거로 보유/부족/보완 판단과 우선순위
- roadmap: 부족 기술 중심 4주 학습 로드맵(주차별 과제 3개)
- resume_revisions: 아래 [수정 대상 문장] 각각을 공고 키워드·직무 연관성이 드러나게 다시 쓴 것(original은 해당 문장 한 줄 그대로, source는 표기된 출처 id). 단어 하나만 바꾸는 수정은 금지. 원문의 수치(420ms, 77%, 51개 등)는 revised에 반드시 그대로 포함. 원문에 없는 사실(지원 회사 도메인·아키텍처에서 일했다는 표현 등) 추가 금지 — 공고와의 연관성은 reason에 쓰세요
- skill_gap: 공고(요구·우대)에 없는 기술은 넣지 마세요
- cover_letter: 근거에 있는 경험만 사용해 작성. 없는 내용은 "[직접 입력: ...]"
- used_sources: 실제로 활용한 출처 id

[목표 공고]
${jobToText(job)}
제출 서류(공고 명시): ${job.documents.join(', ') || '명시 없음'}

[지원자 프로필] 전형 ${profile.career_level}, 경력 ${profile.years}년, 보유기술: ${profile.skills.join(', ') || '없음'}

[규칙 기반 갭] 요구기술 매칭: ${gap.matched.join(', ') || '없음'} / 부족: ${gap.missing.join(', ') || '없음'} / 우대 매칭: ${gap.prefMatched.join(', ') || '없음'}

[근거]
${ctxBlock.block || '(등록된 서류 없음)'}

[수정 대상 문장]
${revLines.map((c, i) => `${i + 1}. (${c.sid}, ${c.section}) ${c.l}`).join('\n') || '(없음)'}

JSON 스키마:
${PREP_SCHEMA}`,
    validate: (o) => Array.isArray(o?.documents) && Array.isArray(o?.skill_gap) && typeof o?.cover_letter === 'string',
    mock: () => mockPrep(job, profile, gap, need, preferred, hits, ctxBlock.sources),
  });

  // 수정안 검증: 한 줄짜리 원문 + 실질적 변경만 인정, 부족하면 규칙 기반 수정안으로 보충
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const nums = (s) => String(s).match(/\d+(\.\d+)?/g) || [];
  const companyWords = [job.company, ...String(job.description).split(/[\s·,.]+/).filter((w) => w.length >= 3 && /[A-Z]{2,}|멀티테넌트|도메인/.test(w))];
  data.resume_revisions = (data.resume_revisions || []).filter((r) =>
    r?.original && r?.revised && !/\n/.test(r.original.trim()) && r.original.length <= 200
    && nums(r.original).every((n) => nums(r.revised).includes(n)) // 원문 수치 보존
    && !companyWords.some((w) => w && r.revised.includes(w) && !r.original.includes(w)) // 지원 회사 맥락 날조 방지
    && norm(r.original) !== norm(r.revised) && Math.abs(norm(r.revised).length - norm(r.original).length) + (norm(r.revised).includes(norm(r.original)) ? 0 : 10) >= 8);
  if (data.resume_revisions.length < 2 && mode !== 'mock') {
    const fallback = mockPrep(job, profile, gap, need, preferred, hits, ctxBlock.sources).resume_revisions
      .filter((m) => !data.resume_revisions.some((r) => norm(r.original) === norm(m.original)));
    data.resume_revisions.push(...fallback.slice(0, 3 - data.resume_revisions.length).map((m) => ({ ...m, rule: true })));
  }

  // 공고에 없는 기술을 '부족'으로 판정한 항목은 참고로 강등
  const jobSkillSet = new Set([...need, ...preferred].map((s) => s.toLowerCase()));
  data.skill_gap = (data.skill_gap || []).map((g) => (g.status === '부족' && !jobSkillSet.has(String(g.skill).toLowerCase())
    ? { ...g, status: '참고', priority: '하' } : g));

  // 결정론 우선: 규칙 기반 갭(요구 기술 보유/부족, 우대 미보유)이 LLM 결과에 빠져 있으면 보완
  const inGap = new Set((data.skill_gap || []).map((g) => String(g.skill).toLowerCase()));
  const add = (skill, status, priority, reason) => { if (!inGap.has(skill.toLowerCase())) data.skill_gap.push({ skill, status, priority, reason, rule: true }); };
  gap.missing.forEach((s) => add(s, '부족', '상', '공고 요구 기술이지만 서류에서 확인되지 않음'));
  preferred.filter((s) => !gap.prefMatched.includes(s)).forEach((s) => add(s, '보완', '중', '우대사항 기술'));
  gap.matched.forEach((s) => add(s, '보유', '하', '이력서에서 확인됨 · 면접 심화 질문 대비'));
  const order = { 부족: 0, 보완: 1, 보유: 2, 참고: 3 };
  data.skill_gap.sort((a, b) => (order[a.status] ?? 1) - (order[b.status] ?? 1));

  // 출처 검증: 존재하는 id만 남김
  const validIds = new Set(ctxBlock.sources.map((s) => s.id));
  data.used_sources = (data.used_sources || []).filter((id) => validIds.has(id));
  data.sources = ctxBlock.sources;
  data.gap_rule = { matched: gap.matched, missing: gap.missing, preferred_matched: gap.prefMatched, skill_score: +gap.score.toFixed(3) };
  ctx.db.prepare('INSERT INTO prep_packages(target_id, content_json, mode, resume_id) VALUES (?,?,?,?)').run(targetId, sj(data), mode, profile.resumeId);
  return { ...latestPrep(ctx, targetId) };
}

/** 최신 준비 패키지 (resumeId를 주면 그 이력서로 만든 것 중 최신) */
export function latestPrep(ctx, targetId, resumeId = null) {
  if (!ctx.db.prepare('SELECT 1 FROM targets WHERE id=? AND user_id=?').get(targetId, uid(ctx))) return null;
  const p = resumeId
    ? ctx.db.prepare('SELECT * FROM prep_packages WHERE target_id=? AND resume_id=? ORDER BY id DESC LIMIT 1').get(targetId, resumeId)
    : ctx.db.prepare('SELECT * FROM prep_packages WHERE target_id=? ORDER BY id DESC LIMIT 1').get(targetId);
  if (!p) return null;
  const resume = p.resume_id ? ctx.db.prepare('SELECT title FROM documents WHERE id=?').get(p.resume_id) : null;
  return { id: p.id, target_id: p.target_id, mode: p.mode, created_at: p.created_at,
    resume_id: p.resume_id, resume_title: resume?.title || null, ...pj(p.content_json, {}) };
}

export function labeler(ctx) {
  return (h) => {
    if (h.owner_type === 'knowledge') {
      const k = ctx.db.prepare('SELECT title FROM knowledge_docs WHERE id=?').get(h.owner_id);
      return `지식: ${k?.title || h.owner_id}`;
    }
    if (h.owner_type === 'job') {
      const j = getJob(ctx.db, h.owner_id);
      return `공고: ${j?.company || h.owner_id}`;
    }
    const d = ctx.db.prepare('SELECT title FROM documents WHERE id=?').get(h.owner_id);
    return `${h.owner_type === 'resume' ? '이력서' : '포트폴리오'}: ${d?.title || h.owner_id} #${h.chunk_index + 1}`;
  };
}

const extractSkillsCount = (text, need) => need.filter((s) => text.toLowerCase().includes(s.toLowerCase())).length;

/** 근거 청크에서 수정 가치가 큰 "성과/행동" 한 줄 문장을 골라 순위화 (LLM 입력과 Mock 공용) */
export function pickRevisionLines(hits, sources, need, limit = 4) {
  const candidates = [];
  for (const h of hits.filter((x) => x.owner_type !== 'knowledge')) {
    const sid = sources.find((s) => s.owner_type === h.owner_type && s.owner_id === h.owner_id && s.chunk_index === h.chunk_index)?.id;
    const section = (h.text.match(/^\[([^\]]*)\]/) || [, '경력/프로젝트'])[1].split(' > ').pop();
    for (const raw of h.text.replace(/^\[[^\]]*\]\n/, '').split('\n')) {
      const l = raw.replace(/^[-*]\s*/, '').trim();
      if (l.length < 15 || /^(기간|역할|희망|이메일|연락처|github|language|backend|database|devops|collaboration|사용\s*기술)/i.test(l)) continue;
      const rank = (/\d/.test(l) ? 2 : 0) + (/개선|해결|단축|감소|구축|달성|도입|설계|구현/.test(l) ? 2 : 0) + extractSkillsCount(l, need);
      candidates.push({ l, sid, section, rank });
    }
  }
  const seen = new Set();
  return candidates.sort((a, b) => b.rank - a.rank).filter((c) => !seen.has(c.l) && seen.add(c.l)).slice(0, limit);
}

// ---------- Mock ----------

function mockPrep(job, profile, gap, need, preferred, hits, sources) {
  const docs = [
    { name: '이력서', required: true, tips: `${need.slice(0, 3).join(', ')} 경험을 상단 '핵심 역량'에 배치하고, 프로젝트 성과를 수치로 표현하세요.` },
    { name: '자기소개서', required: job.documents.some((d) => /자기소개/.test(d)), tips: `${job.company}의 서비스/문화(${(job.culture || '').slice(0, 30)})와 본인 경험을 연결하세요.` },
    { name: '포트폴리오 / GitHub', required: job.documents.some((d) => /포트폴리오|github|깃허브/i.test(d)), tips: 'README에 문제-해결-성과, 아키텍처 다이어그램, 실행 방법을 포함하세요.' },
  ];
  for (const d of job.documents) {
    if (!docs.some((x) => d.includes(x.name.split(' ')[0]))) docs.push({ name: d, required: true, tips: '공고 명시 제출 서류입니다. 양식을 확인하세요.' });
  }
  const skill_gap = [
    ...gap.matched.map((s) => ({ skill: s, status: '보유', priority: '하', reason: '이력서에서 확인됨. 면접 심화 질문 대비 필요' })),
    ...gap.missing.map((s, i) => ({ skill: s, status: '부족', priority: i < 2 ? '상' : '중', reason: '공고 요구 기술이지만 서류에서 확인되지 않음' })),
    ...preferred.filter((s) => !gap.prefMatched.includes(s)).slice(0, 3).map((s) => ({ skill: s, status: '보완', priority: '하', reason: '우대사항' })),
  ];
  const focus = [...gap.missing, ...preferred.filter((s) => !gap.prefMatched.includes(s)), ...gap.matched].slice(0, 4);
  const roadmap = [0, 1, 2, 3].map((w) => {
    const s = focus[w] || focus[0] || need[0] || '직무 기본기';
    const topics = CURRICULUM[s] || [`${s} 공식 문서 핵심 개념`, `${s} 튜토리얼 실습`, `${s} 적용 사례 정리`];
    return w < 3
      ? { week: w + 1, theme: `${s} 집중`, tasks: [...topics.slice(0, 2), `기존 프로젝트에 ${s} 적용해보고 README 정리`] }
      : { week: 4, theme: '실전 마무리', tasks: ['기술 면접 예상질문 20개 답변 정리', `${job.company} 서비스·기술블로그 분석`, '모의 면접 3회 + 피드백 반영'] };
  });
  const resume_revisions = pickRevisionLines(hits, sources, need).map((c) => {
    const kw = need.find((s) => c.l.toLowerCase().includes(s.toLowerCase())) || gap.matched[0] || job.job_role;
    const hasNum = /\d+\s*(%|ms|배|건|개|분|초|명)/.test(c.l);
    const body = c.l.replace(/[.。]$/, '');
    const lead = body.toLowerCase().includes(kw.toLowerCase()) ? body : `[${kw}] ${body}`;
    return {
      section: c.section,
      original: c.l,
      revised: hasNum
        ? `${lead} — ${job.company} ${job.job_role} 업무(${job.description.split(/[.\n]/)[0].slice(0, 25)}…)와 직결되는 경험`
        : `${lead} (성과: [직접 입력: 응답시간·처리량 등 수치])`,
      reason: hasNum
        ? `공고 핵심 기술(${kw})을 문장 앞에 두고 지원 업무와의 연관성을 명시하면 스크리닝에서 눈에 띕니다.`
        : `공고 키워드(${kw})를 앞에 배치하고, 수치 성과를 추가해 설득력을 높이세요.`,
      source: c.sid,
    };
  });
  const proj = profile.projects.slice(0, 2);
  const cover_letter = `## 지원 동기
${job.company} ${job.title} 포지션의 "${job.description.split(/[.\n]/)[0].trim()}" 업무에 매력을 느껴 지원했습니다. 저는 ${gap.matched.slice(0, 3).join(', ') || '[직접 입력: 핵심 기술]'}을(를) 활용한 프로젝트 경험을 바탕으로 이 업무에 빠르게 기여할 수 있습니다.

## 직무 역량
${proj.length ? proj.map((p) => `- **${p.name}**: ${p.description || ''} ${(p.achievements || [])[0] ? `(${p.achievements[0]})` : '[직접 입력: 성과]'}`).join('\n') : '- [직접 입력: 대표 프로젝트와 성과]'}

부족한 ${gap.missing.slice(0, 2).join(', ') || '역량'}은(는) 현재 학습 로드맵에 따라 실습 중이며, 입사 전까지 실무 수준으로 끌어올리겠습니다.

## 입사 후 포부
${job.culture ? `"${job.culture.slice(0, 40)}" 문화 속에서 ` : ''}동료와 함께 성장하며, 1년 안에 [직접 입력: 구체적 목표]를 달성하는 개발자가 되겠습니다.`;
  return {
    documents: docs, skill_gap, roadmap, resume_revisions, cover_letter,
    used_sources: sources.map((s) => s.id).slice(0, 5),
  };
}
