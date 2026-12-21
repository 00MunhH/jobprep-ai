import { pj, sj } from '../db.js';
import { SYSTEM_COACH } from '../ai/llm.js';
import { extractSkills, normalizeSkills } from '../ai/skills.js';
import { maskPII } from '../ai/mask.js';
import { uid, activeResumeId, scopedDocIds } from './scope.js';

const PARSE_SCHEMA = `{
  "name": "이름(없으면 빈 문자열)",
  "career_level": "신입 | 경력",
  "years": 0,
  "summary": "한두 문장 요약",
  "skills": ["Java", "Spring Boot"],
  "projects": [{"name": "", "period": "", "tech": [""], "description": "", "achievements": [""]}],
  "education": [""],
  "certificates": [""]
}`;

/** FR-2.1~2.3 서류 등록: AI 파싱 → 저장 → RAG 인덱싱 */
export async function createDocument(ctx, { kind = 'resume', title, content }) {
  if (!content || content.trim().length < 20) throw httpError(400, '서류 내용이 너무 짧습니다(20자 이상).');
  if (!['resume', 'portfolio'].includes(kind)) throw httpError(400, 'kind는 resume 또는 portfolio 입니다.');
  const masked = maskPII(content);
  const { data, mode } = await ctx.llm.json({
    feature: 'parse_resume',
    system: SYSTEM_COACH,
    maxTokens: 2000,
    temperature: 0,
    prompt: `다음 ${kind === 'resume' ? '이력서' : '포트폴리오'}를 분석해 아래 JSON 스키마로 구조화하세요.
skills는 기술 이름만(영문 표준 표기), projects의 achievements는 원문의 성과 문장을 그대로 사용하세요.

스키마:
${PARSE_SCHEMA}

본문:
"""
${masked.slice(0, 12000)}
"""`,
    validate: (o) => Array.isArray(o?.skills),
    mock: () => mockParseResume(content),
  });
  data.skills = normalizeSkills(data.skills || []);
  const r = ctx.db.prepare('INSERT INTO documents(user_id, kind, title, content, parsed_json, mode) VALUES (?,?,?,?,?,?)')
    .run(uid(ctx), kind, title || (kind === 'resume' ? '내 이력서' : '내 포트폴리오'), content, sj(data), mode);
  const id = Number(r.lastInsertRowid);
  // 새로 등록한 이력서가 활성 이력서가 된다 (이전 이력서 결과는 그대로 남아 비교 가능)
  if (kind === 'resume') ctx.db.prepare('UPDATE preferences SET active_resume_id=? WHERE user_id=?').run(id, uid(ctx));
  const chunks = await ctx.store.index(kind, id, content);
  return { ...getDocument(ctx, id), chunks };
}

export function listDocuments(ctx) {
  const active = activeResumeId(ctx);
  return ctx.db.prepare('SELECT id, kind, title, parsed_json, mode, created_at, length(content) size FROM documents WHERE user_id=? ORDER BY id DESC')
    .all(uid(ctx)).map((d) => ({ ...d, active: d.id === active, parsed: pj(d.parsed_json), parsed_json: undefined }));
}

export function getDocument(ctx, id) {
  const d = ctx.db.prepare('SELECT * FROM documents WHERE id=? AND user_id=?').get(id, uid(ctx));
  if (!d) return null;
  return { ...d, parsed: pj(d.parsed_json), parsed_json: undefined };
}

export function deleteDocument(ctx, id) {
  if (!getDocument(ctx, id)) return false;
  ctx.store.remove('resume', id);
  ctx.store.remove('portfolio', id);
  ctx.db.prepare('UPDATE preferences SET active_resume_id=NULL WHERE active_resume_id=?').run(id);
  return ctx.db.prepare('DELETE FROM documents WHERE id=? AND user_id=?').run(id, uid(ctx)).changes > 0;
}

/** 사용자 프로필: 활성 이력서 + 이 사용자의 포트폴리오 기준 스킬 합집합 */
export function getProfile(ctx) {
  const ids = scopedDocIds(ctx);
  const docs = ids.length
    ? ctx.db.prepare(`SELECT id, kind, title, parsed_json FROM documents WHERE id IN (${ids.map(() => '?').join(',')}) ORDER BY id DESC`).all(...ids)
    : [];
  const parsed = docs.map((d) => ({ ...d, parsed: pj(d.parsed_json, {}) }));
  const resume = parsed.find((d) => d.kind === 'resume')?.parsed || parsed[0]?.parsed || null;
  const pref = getPreferences(ctx);
  const skills = normalizeSkills(parsed.flatMap((d) => d.parsed.skills || []));
  const projects = parsed.flatMap((d) => d.parsed.projects || []);
  return {
    hasDocuments: docs.length > 0,
    documentIds: docs.map((d) => d.id),
    resumeId: parsed.find((d) => d.kind === 'resume')?.id ?? null,
    name: resume?.name || '',
    career_level: resume?.career_level || pref.career_level,
    years: resume?.years || 0,
    summary: resume?.summary || '',
    skills,
    projects,
    interests: pref.interests,
  };
}

export function getPreferences(ctx) {
  ctx.db.prepare('INSERT OR IGNORE INTO preferences(user_id) VALUES (?)').run(uid(ctx));
  const p = ctx.db.prepare('SELECT * FROM preferences WHERE user_id=?').get(uid(ctx));
  return {
    job_roles: pj(p.job_roles, []), career_level: p.career_level,
    locations: pj(p.locations, []), interests: pj(p.interests, []), updated_at: p.updated_at,
  };
}

export function savePreferences(ctx, { job_roles = [], career_level = '신입', locations = [], interests = [] }) {
  if (!['신입', '경력'].includes(career_level)) throw httpError(400, 'career_level은 신입 또는 경력입니다.');
  const ints = Array.isArray(interests) ? interests : String(interests).split(',').map((s) => s.trim()).filter(Boolean);
  ctx.db.prepare(`UPDATE preferences SET job_roles=?, career_level=?, locations=?, interests=?,
    updated_at=datetime('now','localtime') WHERE user_id=?`).run(sj(job_roles), career_level, sj(locations), sj(ints), uid(ctx));
  return getPreferences(ctx);
}

// ---------------- Mock 파서 ----------------
export function mockParseResume(content) {
  const text = content.replace(/\r\n/g, '\n');
  const sections = splitSections(text);
  const find = (re) => sections.find((s) => re.test(s.title));
  const name = (text.match(/^#\s+(.+)$/m)?.[1] || text.match(/이름\s*[:：]\s*(.+)/)?.[1] || '')
    .replace(/(이력서|포트폴리오|resume)/gi, '').replace(/[-|·].*$/, '').trim();
  const yearsMatch = text.match(/(?:총\s*)?경력\s*[:：]?\s*(\d+)\s*년|(\d+)\s*년차/);
  const years = yearsMatch ? Number(yearsMatch[1] || yearsMatch[2]) : 0;
  const projSec = sections.filter((s) => s.level === 3 && /프로젝트|project/i.test(s.parent || ''));
  const projects = projSec.map((s) => {
    const lines = s.body.split('\n').map((l) => l.replace(/^[-*]\s*/, '').trim()).filter(Boolean);
    const period = (s.body.match(/(\d{4}[.\-/]\d{1,2}\s*[~\-–]\s*(\d{4}[.\-/]\d{1,2}|현재))/) || [])[1] || '';
    return {
      name: s.title.replace(/\(.*?\)/g, '').trim(),
      period,
      tech: extractSkills(s.body),
      description: lines.find((l) => !/^\d{4}/.test(l) && !/^(기간|사용\s*기술|기술\s*스택)/.test(l)) || '',
      achievements: lines.filter((l) => /\d+\s*(%|배|ms|초|건|명|만|개|위)|개선|단축|향상|감소|증가/.test(l)).slice(0, 4),
    };
  });
  const listOf = (re) => (find(re)?.body || '').split('\n').map((l) => l.replace(/^[-*]\s*/, '').trim()).filter(Boolean);
  const intro = find(/소개|요약|summary|about/i)?.body.split('\n').find((l) => l.trim()) || '';
  return {
    name,
    career_level: years > 0 && !/신입/.test(text.slice(0, 300)) ? '경력' : '신입',
    years,
    summary: intro.replace(/^[-*]\s*/, '').trim().slice(0, 200),
    skills: extractSkills(text),
    projects,
    education: listOf(/학력|교육|education/i).slice(0, 5),
    certificates: listOf(/자격|certificate|수상/i).slice(0, 6),
  };
}

function splitSections(text) {
  const out = [];
  let cur = { title: '', level: 0, body: '', parent: '' };
  let h2 = '';
  for (const line of text.split('\n')) {
    const m = line.match(/^(#{1,3})\s+(.*)$/);
    if (m) {
      out.push(cur);
      const level = m[1].length;
      if (level <= 2) h2 = m[2];
      cur = { title: m[2].trim(), level, body: '', parent: level === 3 ? h2 : '' };
    } else cur.body += line + '\n';
  }
  out.push(cur);
  return out.filter((s) => s.title || s.body.trim());
}

export function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
}
