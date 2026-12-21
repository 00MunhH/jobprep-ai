import express from 'express';
import { getJob } from './db.js';
import * as docs from './services/documents.js';
import * as jobs from './services/jobs.js';
import * as rec from './services/recommend.js';
import * as prep from './services/prep.js';
import * as daily from './services/daily.js';
import * as iv from './services/interview.js';
import * as chat from './services/chat.js';

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).then((out) => {
  if (!res.headersSent) res.json(out === undefined ? { ok: true } : out); // null은 그대로 null 반환
}).catch(next);
const id = (req, name = 'id') => {
  const n = Number(req.params[name]);
  if (!Number.isInteger(n) || n <= 0) throw docs.httpError(400, `잘못된 ${name}`);
  return n;
};

export function buildRouter(ctx) {
  const r = express.Router();

  // 메타
  r.get('/status', wrap(() => ({
    ai: ctx.llm.status(),
    counts: {
      jobs: ctx.db.prepare('SELECT COUNT(*) c FROM job_postings').get().c,
      documents: ctx.db.prepare('SELECT COUNT(*) c FROM documents').get().c,
      targets: ctx.db.prepare('SELECT COUNT(*) c FROM targets').get().c,
      knowledge: ctx.db.prepare('SELECT COUNT(*) c FROM knowledge_docs').get().c,
    },
  })));
  r.get('/meta', wrap(() => ({ roles: jobs.ROLES, locations: jobs.LOCATIONS, career_levels: ['신입', '경력'] })));
  r.get('/ai-logs', wrap(() => ctx.db.prepare('SELECT * FROM ai_logs ORDER BY id DESC LIMIT 50').all()));

  // FR-1 채용공고
  r.get('/jobs', wrap((req) => jobs.searchJobs(ctx, { ...req.query, semantic: req.query.semantic === '1' || req.query.semantic === 'true' })));
  r.get('/jobs/:id', wrap((req) => {
    const j = getJob(ctx.db, id(req));
    if (!j) throw docs.httpError(404, '공고를 찾을 수 없습니다.');
    return j;
  }));
  r.get('/jobs/:id/summary', wrap((req) => jobs.summarizeJob(ctx, id(req), { refresh: req.query.refresh === '1' })));
  r.get('/jobs/:id/fit', wrap((req) => jobs.jobFit(ctx, id(req))));
  r.post('/jobs/import', wrap(async (req, res) => { res.status(201); return jobs.importJob(ctx, req.body || {}); }));

  // FR-2 서류
  r.get('/documents', wrap(() => docs.listDocuments(ctx)));
  r.post('/documents', wrap(async (req, res) => { res.status(201); return docs.createDocument(ctx, req.body || {}); }));
  r.get('/documents/:id', wrap((req) => {
    const d = docs.getDocument(ctx, id(req));
    if (!d) throw docs.httpError(404, '서류를 찾을 수 없습니다.');
    return d;
  }));
  r.delete('/documents/:id', wrap((req) => ({ deleted: docs.deleteDocument(ctx, id(req)) })));
  r.get('/profile', wrap(() => docs.getProfile(ctx)));

  // FR-3 희망조건·추천
  r.get('/preferences', wrap(() => docs.getPreferences(ctx)));
  r.put('/preferences', wrap((req) => docs.savePreferences(ctx, req.body || {})));
  r.post('/recommendations', wrap((req) => rec.recommend(ctx, req.body || {})));
  r.get('/recommendations/latest', wrap(() => rec.latestRecommendations(ctx)));

  // FR-4 목표·준비 패키지
  r.get('/targets', wrap(() => prep.listTargets(ctx)));
  r.post('/targets', wrap((req, res) => { res.status(201); return prep.createTarget(ctx, Number(req.body?.job_id)); }));
  r.get('/targets/:id', wrap((req) => {
    const t = prep.getTarget(ctx, id(req));
    if (!t) throw docs.httpError(404, '목표를 찾을 수 없습니다.');
    return t;
  }));
  r.delete('/targets/:id', wrap((req) => ({ deleted: prep.deleteTarget(ctx, id(req)) })));
  r.post('/targets/:id/prep', wrap((req) => prep.generatePrep(ctx, id(req))));
  r.get('/targets/:id/prep', wrap((req) => prep.latestPrep(ctx, id(req))));

  // FR-5 데일리
  r.get('/targets/:id/daily', wrap((req) => daily.getOrCreateDaily(ctx, id(req), req.query.date || daily.today())));
  r.get('/targets/:id/plans', wrap((req) => daily.listPlans(ctx, id(req))));
  r.patch('/plans/:id/tasks/:taskId', wrap((req) => daily.toggleTask(ctx, id(req), req.params.taskId, req.body?.done)));

  // FR-6 면접 연습
  r.post('/questions/:id/answers', wrap((req, res) => { res.status(201); return iv.submitAnswer(ctx, id(req), req.body?.answer); }));
  r.get('/questions/:id/answers', wrap((req) => iv.answersFor(ctx, id(req))));
  r.get('/targets/:id/report', wrap((req) => iv.report(ctx, id(req))));
  r.post('/targets/:id/supplement', wrap((req) => iv.supplement(ctx, id(req), req.body?.topic)));
  r.patch('/weaknesses/:id', wrap((req) => iv.setWeaknessResolved(ctx, id(req), req.body?.resolved !== false)));

  // FR-7 챗
  r.post('/chat', wrap((req) => chat.chat(ctx, req.body?.message)));
  r.get('/chat', wrap(() => chat.chatHistory(ctx)));

  // 에러 핸들러
  r.use((err, req, res, _next) => {
    const status = err.status || 500;
    if (status >= 500) console.error('[API]', err);
    res.status(status).json({ error: err.message || '서버 오류' });
  });
  return r;
}
