// 통합 테스트: 사용자별·이력서별 구분 (인메모리 DB, Mock AI)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createContext, createApp } from '../src/server.js';

let server, base;
const resume = fs.readFileSync(new URL('../examples/sample_resume.md', import.meta.url), 'utf8');
const resume2 = `# 이서준 이력서
## 소개
데이터 엔지니어 지망 신입입니다.
## 기술 스택
Python, SQL, Airflow, Spark, AWS
## 프로젝트
### 로그 파이프라인 구축 (2026.03 ~ 2026.06)
- Airflow로 일 120만 건 로그 적재 배치를 만들어 처리 시간을 40% 단축
- Spark 집계 쿼리 튜닝으로 비용 30% 절감`;

async function call(user, method, path, body) {
  const headers = { 'X-User-Id': String(user) };
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch(base + '/api' + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json() };
}

before(async () => {
  const ctx = createContext({ dbPath: ':memory:', aiMode: 'mock' });
  server = createApp(ctx).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const S = {};

test('TC-A21 사용자 추가 · 없는 사용자는 404', async () => {
  const r = await call(1, 'POST', '/users', { name: '지원자B' });
  assert.equal(r.status, 201);
  S.u2 = r.body.id;
  assert.ok(S.u2 > 1);
  assert.equal((await call(999, 'GET', '/documents')).status, 404);
  assert.equal((await call(1, 'POST', '/users', { name: '' })).status, 400);
});

test('TC-A22 서류는 사용자별로 분리된다', async () => {
  const a = await call(1, 'POST', '/documents', { kind: 'resume', title: 'A 이력서', content: resume });
  const b = await call(S.u2, 'POST', '/documents', { kind: 'resume', title: 'B 이력서', content: resume2 });
  assert.equal(a.status, 201); assert.equal(b.status, 201);
  S.docA = a.body.id; S.docB = b.body.id;
  const listA = (await call(1, 'GET', '/documents')).body;
  const listB = (await call(S.u2, 'GET', '/documents')).body;
  assert.deepEqual(listA.map((d) => d.id), [S.docA]);
  assert.deepEqual(listB.map((d) => d.id), [S.docB]);
  // 다른 사용자의 서류는 조회·삭제 불가
  assert.equal((await call(S.u2, 'GET', `/documents/${S.docA}`)).status, 404);
  assert.equal((await call(S.u2, 'DELETE', `/documents/${S.docA}`)).body.deleted, false);
  // 프로필 스킬이 섞이지 않는다
  const pB = (await call(S.u2, 'GET', '/profile')).body;
  assert.ok(pB.skills.includes('Airflow'));
  assert.ok(!pB.skills.includes('Spring Boot'));
});

test('TC-A23 활성 이력서 전환 → 추천·준비 패키지에 resume_id 기록', async () => {
  const second = await call(1, 'POST', '/documents', { kind: 'resume', title: 'A 이력서 v2', content: resume.replace('김지원', '김지원 v2') });
  S.docA2 = second.body.id;
  const docs = (await call(1, 'GET', '/documents')).body;
  assert.equal(docs.find((d) => d.active).id, S.docA2, '새 이력서가 활성');

  const r1 = await call(1, 'POST', '/recommendations', {});
  assert.equal(r1.body.resume_id, S.docA2);
  assert.equal((await call(1, 'PUT', '/me/active-resume', { resume_id: S.docA })).status, 200);
  const r2 = await call(1, 'POST', '/recommendations', {});
  assert.equal(r2.body.resume_id, S.docA);
  // 다른 사용자의 이력서는 활성으로 지정 불가
  assert.equal((await call(1, 'PUT', '/me/active-resume', { resume_id: S.docB })).status, 404);

  const t = await call(1, 'POST', '/targets', { job_id: r2.body.items[0].job.id });
  S.targetA = t.body.id;
  const p = await call(1, 'POST', `/targets/${S.targetA}/prep`);
  assert.equal(p.body.resume_id, S.docA);
  assert.equal(p.body.resume_title, 'A 이력서');
  // RAG 근거는 활성 이력서(+포트폴리오)만 — 비활성 v2·다른 사용자 서류가 섞이지 않는다
  for (const s of p.body.sources.filter((x) => ['resume', 'portfolio'].includes(x.owner_type))) assert.equal(s.owner_id, S.docA);
});

test('TC-A24 목표·면접 기록은 다른 사용자에게 보이지 않는다', async () => {
  assert.equal((await call(S.u2, 'GET', `/targets/${S.targetA}`)).status, 404);
  assert.equal((await call(S.u2, 'POST', `/targets/${S.targetA}/prep`)).status, 404);
  assert.equal((await call(S.u2, 'GET', `/targets/${S.targetA}/daily`)).status, 404);
  assert.deepEqual((await call(S.u2, 'GET', '/targets')).body, []);
  assert.equal((await call(S.u2, 'GET', '/recommendations/latest')).body, null);
});

test('TC-A25 사용자 현황: 이력서별 추천·준비 패키지 묶음', async () => {
  const o = (await call(1, 'GET', '/me/overview')).body;
  assert.equal(o.active_resume_id, S.docA);
  const a = o.resumes.find((r) => r.id === S.docA);
  const a2 = o.resumes.find((r) => r.id === S.docA2);
  assert.ok(a.recommendation && a2.recommendation, '두 이력서 모두 추천 회차 보유');
  assert.notEqual(a.recommendation.batch_id, a2.recommendation.batch_id);
  assert.equal(a.prep_packages.length, 1);
  assert.equal(a2.prep_packages.length, 0);
  assert.equal(o.targets[0].resume_id, S.docA);
  const users = (await call(1, 'GET', '/users')).body;
  assert.equal(users.find((u) => u.id === 1).resumes, 2);
  assert.equal(users.find((u) => u.id === S.u2).resumes, 1);
});
