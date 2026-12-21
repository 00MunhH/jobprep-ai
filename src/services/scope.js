/**
 * 사용자·이력서 범위(scope)
 * - 요청마다 X-User-Id 헤더로 사용자를 고른다 (없으면 1번 기본 사용자).
 * - 사용자마다 "활성 이력서"가 하나 있고, AI 기능은 [활성 이력서 + 그 사용자의 포트폴리오]만 근거로 쓴다.
 * - 추천·준비 패키지 결과에는 생성 당시의 resume_id를 남겨, 이력서별로 결과를 비교할 수 있다.
 */
import { httpError } from './documents.js';

export const uid = (ctx) => ctx.userId ?? 1;

export function requireUser(ctx, id) {
  const u = ctx.db.prepare('SELECT * FROM users WHERE id=?').get(id);
  if (!u) throw httpError(404, '사용자를 찾을 수 없습니다.');
  return u;
}

/** 활성 이력서 id: 지정값이 이 사용자 것이면 그것, 아니면 가장 최근 이력서 (없으면 null) */
export function activeResumeId(ctx) {
  const pref = ctx.db.prepare('SELECT active_resume_id FROM preferences WHERE user_id=?').get(uid(ctx));
  const chosen = pref?.active_resume_id;
  if (chosen && ctx.db.prepare("SELECT 1 FROM documents WHERE id=? AND user_id=? AND kind='resume'").get(chosen, uid(ctx))) return chosen;
  return ctx.db.prepare("SELECT id FROM documents WHERE user_id=? AND kind='resume' ORDER BY id DESC LIMIT 1").get(uid(ctx))?.id ?? null;
}

export function setActiveResume(ctx, docId) {
  const d = ctx.db.prepare("SELECT id FROM documents WHERE id=? AND user_id=? AND kind='resume'").get(docId, uid(ctx));
  if (!d) throw httpError(404, '이 사용자의 이력서가 아닙니다.');
  ctx.db.prepare('UPDATE preferences SET active_resume_id=? WHERE user_id=?').run(docId, uid(ctx));
  return { active_resume_id: docId };
}

/** RAG 근거로 쓸 서류 id: 활성 이력서 + 이 사용자의 포트폴리오 전부 */
export function scopedDocIds(ctx) {
  const ids = ctx.db.prepare("SELECT id FROM documents WHERE user_id=? AND kind='portfolio'").all(uid(ctx)).map((r) => r.id);
  const rid = activeResumeId(ctx);
  return rid ? [rid, ...ids] : ids;
}

/** 내 서류(활성 이력서+포트폴리오) 한정 의미 검색 — 다른 사용자의 서류는 근거로 섞이지 않는다 */
export async function searchMyDocs(ctx, query, k = 3) {
  const ownerIds = scopedDocIds(ctx);
  if (!ownerIds.length) return [];
  return ctx.store.search(query, { types: ['resume', 'portfolio'], ownerIds, k });
}

export function listUsers(ctx) {
  return ctx.db.prepare(`SELECT u.id, u.name, u.created_at, p.active_resume_id,
      (SELECT COUNT(*) FROM documents d WHERE d.user_id=u.id AND d.kind='resume') resumes,
      (SELECT COUNT(*) FROM documents d WHERE d.user_id=u.id AND d.kind='portfolio') portfolios,
      (SELECT COUNT(*) FROM targets t WHERE t.user_id=u.id) targets
    FROM users u LEFT JOIN preferences p ON p.user_id=u.id ORDER BY u.id`).all();
}

export function createUser(ctx, { name } = {}) {
  const n = String(name || '').trim();
  if (!n || n.length > 40) throw httpError(400, '사용자 이름을 1~40자로 입력하세요.');
  const id = Number(ctx.db.prepare('INSERT INTO users(name) VALUES (?)').run(n).lastInsertRowid);
  ctx.db.prepare('INSERT OR IGNORE INTO preferences(user_id) VALUES (?)').run(id);
  return listUsers(ctx).find((u) => u.id === id);
}

/**
 * 사용자 현황: 이력서별로 추천·준비 패키지·면접 연습 결과를 묶어 보여준다.
 * 추천/준비 패키지는 생성 시점의 resume_id, 면접 연습은 목표(target)의 최신 준비 패키지 기준.
 */
export function userOverview(ctx) {
  const u = requireUser(ctx, uid(ctx));
  const active = activeResumeId(ctx);
  const docs = ctx.db.prepare(`SELECT id, kind, title, mode, created_at, length(content) size FROM documents
    WHERE user_id=? ORDER BY id DESC`).all(u.id);
  const resumes = docs.filter((d) => d.kind === 'resume').map((d) => {
    const batch = ctx.db.prepare(`SELECT batch_id, MAX(created_at) created_at, COUNT(*) n FROM recommendations
      WHERE user_id=? AND resume_id=? GROUP BY batch_id ORDER BY MAX(id) DESC LIMIT 1`).get(u.id, d.id);
    const top = batch ? ctx.db.prepare(`SELECT r.score, r.job_id, c.name company, j.title FROM recommendations r
      JOIN job_postings j ON j.id=r.job_id JOIN companies c ON c.id=j.company_id
      WHERE r.batch_id=? ORDER BY r.score DESC LIMIT 3`).all(batch.batch_id) : [];
    const preps = ctx.db.prepare(`SELECT p.id, p.target_id, p.created_at, p.mode, c.name company, j.title FROM prep_packages p
      JOIN targets t ON t.id=p.target_id JOIN job_postings j ON j.id=t.job_id JOIN companies c ON c.id=j.company_id
      WHERE t.user_id=? AND p.resume_id=? ORDER BY p.id DESC`).all(u.id, d.id);
    return {
      ...d, active: d.id === active,
      recommendation: batch ? { batch_id: batch.batch_id, created_at: batch.created_at, count: batch.n,
        top: top.map((t) => ({ ...t, score: +t.score.toFixed(3) })) } : null,
      prep_packages: preps,
    };
  });
  const targets = ctx.db.prepare(`SELECT t.id, t.status, c.name company, j.title,
      (SELECT resume_id FROM prep_packages p WHERE p.target_id=t.id ORDER BY p.id DESC LIMIT 1) resume_id,
      (SELECT COUNT(*) FROM daily_plans dp WHERE dp.target_id=t.id) plans,
      (SELECT COUNT(*) FROM practice_answers a JOIN interview_questions q ON q.id=a.question_id WHERE q.target_id=t.id) answers,
      (SELECT ROUND(AVG(a.score)) FROM practice_answers a JOIN interview_questions q ON q.id=a.question_id WHERE q.target_id=t.id) avg_score,
      (SELECT COUNT(*) FROM weaknesses w WHERE w.target_id=t.id AND w.resolved=0) open_weaknesses
    FROM targets t JOIN job_postings j ON j.id=t.job_id JOIN companies c ON c.id=j.company_id
    WHERE t.user_id=? ORDER BY t.id DESC`).all(u.id);
  return {
    user: { id: u.id, name: u.name, created_at: u.created_at },
    active_resume_id: active,
    portfolios: docs.filter((d) => d.kind === 'portfolio'),
    resumes, targets,
    chat_messages: ctx.db.prepare('SELECT COUNT(*) c FROM chat_messages WHERE user_id=?').get(u.id).c,
  };
}
