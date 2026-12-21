import express from 'express';
import { getJob } from './db.js';
import * as docs from './services/documents.js';
import * as jobs from './services/jobs.js';
import * as rec from './services/recommend.js';
import * as prep from './services/prep.js';
import * as daily from './services/daily.js';
import * as iv from './services/interview.js';
import * as chat from './services/chat.js';
import * as scope from './services/scope.js';

/** 핸들러는 (req, res, ctx)를 받는다. ctx는 요청 사용자(userId)가 붙은 컨텍스트 */
const wrap = (fn) => (req, res, next) => Promise.resolve().then(() => fn(req, res, req.ctx)).then((out) => {
  if (!res.headersSent) res.json(out === undefined ? { ok: true } : out); // null은 그대로 null 반환
}).catch(next);
const id = (req, name = 'id') => {
  const n = Number(req.params[name]);
  if (!Number.isInteger(n) || n <= 0) throw docs.httpError(400, `잘못된 ${name}`);
  return n;
};

export function buildRouter(rootCtx) {
  const r = express.Router();

  // 사용자 구분: X-User-Id 헤더(없으면 1번 기본 사용자). 요청마다 userId가 붙은 컨텍스트를 만든다.
  r.use((req, res, next) => {
    const userId = Number(req.get('x-user-id') ?? req.query.user ?? 1);
    if (!Number.isInteger(userId) || userId <= 0) return next(docs.httpError(400, '잘못된 사용자 id'));
    if (!rootCtx.db.prepare('SELECT 1 FROM users WHERE id=?').get(userId)) return next(docs.httpError(404, '사용자를 찾을 수 없습니다.'));
    req.ctx = Object.assign(Object.create(rootCtx), { userId });
    next();
  });

  // 메타
  r.get('/status', wrap((req, res, ctx) => ({
    ai: ctx.llm.status(),
    user_id: ctx.userId,
    counts: {
      jobs: ctx.db.prepare('SELECT COUNT(*) c FROM job_postings').get().c,
      documents: ctx.db.prepare('SELECT COUNT(*) c FROM documents WHERE user_id=?').get(ctx.userId).c,
      targets: ctx.db.prepare('SELECT COUNT(*) c FROM targets WHERE user_id=?').get(ctx.userId).c,
      knowledge: ctx.db.prepare('SELECT COUNT(*) c FROM knowledge_docs').get().c,
      users: ctx.db.prepare('SELECT COUNT(*) c FROM users').get().c,
    },
  })));
  r.get('/meta', wrap(() => ({ roles: jobs.ROLES, locations: jobs.LOCATIONS, career_levels: ['신입', '경력'] })));
  r.get('/ai-logs', wrap((req, res, ctx) => ctx.db.prepare('SELECT * FROM ai_logs ORDER BY id DESC LIMIT 50').all()));

  // 사용자·이력서 구분
  r.get('/users', wrap((req, res, ctx) => scope.listUsers(ctx)));
  r.post('/users', wrap((req, res, ctx) => { res.status(201); return scope.createUser(ctx, req.body || {}); }));
  r.get('/me/overview', wrap((req, res, ctx) => scope.userOverview(ctx)));
  r.put('/me/active-resume', wrap((req, res, ctx) => scope.setActiveResume(ctx, Number(req.body?.resume_id))));

  // FR-1 채용공고 (공용)
  r.get('/jobs', wrap((req, res, ctx) => jobs.searchJobs(ctx, { ...req.query, semantic: req.query.semantic === '1' || req.query.semantic === 'true' })));
  r.get('/jobs/:id', wrap((req, res, ctx) => {
    const j = getJob(ctx.db, id(req));
    if (!j) throw docs.httpError(404, '공고를 찾을 수 없습니다.');
    return j;
  }));
  r.get('/jobs/:id/summary', wrap((req, res, ctx) => jobs.summarizeJob(ctx, id(req), { refresh: req.query.refresh === '1' })));
  r.get('/jobs/:id/fit', wrap((req, res, ctx) => jobs.jobFit(ctx, id(req))));
  r.post('/jobs/import', wrap(async (req, res, ctx) => {
    const { text, url, source_url } = req.body || {};
    const job = await jobs.importJob(ctx, { text, url, source_url });
    res.status(job.duplicate ? 200 : 201);
    return job;
  }));

  // FR-2 서류 (사용자별)
  r.get('/documents', wrap((req, res, ctx) => docs.listDocuments(ctx)));
  r.post('/documents', wrap(async (req, res, ctx) => { res.status(201); return docs.createDocument(ctx, req.body || {}); }));
  r.get('/documents/:id', wrap((req, res, ctx) => {
    const d = docs.getDocument(ctx, id(req));
    if (!d) throw docs.httpError(404, '서류를 찾을 수 없습니다.');
    return d;
  }));
  r.delete('/documents/:id', wrap((req, res, ctx) => ({ deleted: docs.deleteDocument(ctx, id(req)) })));
  r.get('/profile', wrap((req, res, ctx) => docs.getProfile(ctx)));

  // FR-3 희망조건·추천
  r.get('/preferences', wrap((req, res, ctx) => docs.getPreferences(ctx)));
  r.put('/preferences', wrap((req, res, ctx) => docs.savePreferences(ctx, req.body || {})));
  r.post('/recommendations', wrap((req, res, ctx) => rec.recommend(ctx, req.body || {})));
  r.get('/recommendations/latest', wrap((req, res, ctx) => rec.latestRecommendations(ctx)));

  // FR-4 목표·준비 패키지
  r.get('/targets', wrap((req, res, ctx) => prep.listTargets(ctx)));
  r.post('/targets', wrap((req, res, ctx) => { res.status(201); return prep.createTarget(ctx, Number(req.body?.job_id)); }));
  r.get('/targets/:id', wrap((req, res, ctx) => {
    const t = prep.getTarget(ctx, id(req));
    if (!t) throw docs.httpError(404, '목표를 찾을 수 없습니다.');
    return t;
  }));
  r.delete('/targets/:id', wrap((req, res, ctx) => ({ deleted: prep.deleteTarget(ctx, id(req)) })));
  r.post('/targets/:id/prep', wrap((req, res, ctx) => prep.generatePrep(ctx, id(req))));
  r.get('/targets/:id/prep', wrap((req, res, ctx) => prep.latestPrep(ctx, id(req), Number(req.query.resume_id) || null)));

  // FR-5 데일리
  r.get('/targets/:id/daily', wrap((req, res, ctx) => daily.getOrCreateDaily(ctx, id(req), req.query.date || daily.today())));
  r.get('/targets/:id/plans', wrap((req, res, ctx) => daily.listPlans(ctx, id(req))));
  r.patch('/plans/:id/tasks/:taskId', wrap((req, res, ctx) => daily.toggleTask(ctx, id(req), req.params.taskId, req.body?.done)));

  // FR-6 면접 연습
  r.post('/questions/:id/answers', wrap((req, res, ctx) => { res.status(201); return iv.submitAnswer(ctx, id(req), req.body?.answer); }));
  r.get('/questions/:id/answers', wrap((req, res, ctx) => iv.answersFor(ctx, id(req))));
  r.get('/targets/:id/report', wrap((req, res, ctx) => iv.report(ctx, id(req))));
  r.post('/targets/:id/supplement', wrap((req, res, ctx) => iv.supplement(ctx, id(req), req.body?.topic)));
  r.patch('/weaknesses/:id', wrap((req, res, ctx) => iv.setWeaknessResolved(ctx, id(req), req.body?.resolved !== false)));

  // FR-7 챗
  r.post('/chat', wrap((req, res, ctx) => chat.chat(ctx, req.body?.message)));
  r.get('/chat', wrap((req, res, ctx) => chat.chatHistory(ctx)));

  // 에러 핸들러
  r.use((err, req, res, _next) => {
    const status = err.status || 500;
    if (status >= 500) console.error('[API]', err);
    res.status(status).json({ error: err.message || '서버 오류' });
  });
  return r;
}
