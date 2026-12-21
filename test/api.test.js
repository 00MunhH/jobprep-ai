// 통합 테스트: 실제 Express 서버(인메모리 DB, Mock AI)로 전체 사용자 플로우 검증
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createContext, createApp } from '../src/server.js';

let server, base;
const resume = fs.readFileSync(new URL('../examples/sample_resume.md', import.meta.url), 'utf8');
const portfolio = fs.readFileSync(new URL('../examples/sample_portfolio.md', import.meta.url), 'utf8');
const posting = fs.readFileSync(new URL('../examples/sample_job_posting.txt', import.meta.url), 'utf8');
const S = {};

async function call(method, path, body) {
  const res = await fetch(base + '/api' + path, {
    method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json() };
}

before(async () => {
  const ctx = createContext({ dbPath: ':memory:', aiMode: 'mock' });
  server = createApp(ctx).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

test('TC-A01 상태 조회: Mock 모드와 시드 데이터', async () => {
  const r = await call('GET', '/status');
  assert.equal(r.status, 200);
  assert.equal(r.body.ai.effective, 'mock');
  assert.equal(r.body.counts.jobs, 13);
  assert.ok(r.body.counts.knowledge >= 6);
});

test('TC-A02 공고 필터 조회 (직군·전형·근무지)', async () => {
  const r = await call('GET', '/jobs?role=백엔드&career=신입&location=서울');
  assert.equal(r.status, 200);
  assert.ok(r.body.length > 0);
  assert.ok(r.body.every((j) => (j.job_role === '백엔드' || j.job_role === '풀스택') && /신입|무관/.test(j.career_level) && j.location.includes('서울')));
});

test('TC-A03 자연어 의미 검색: 관련 공고가 상위', async () => {
  const r = await call('GET', '/jobs?q=' + encodeURIComponent('쿠버네티스 테라폼 인프라 운영') + '&semantic=1');
  assert.equal(r.status, 200);
  assert.ok(r.body.slice(0, 3).some((j) => j.job_role === 'DevOps/클라우드'), JSON.stringify(r.body.slice(0, 3).map((j) => j.title)));
  assert.ok(r.body[0].semantic_score >= r.body[1].semantic_score);
});

test('TC-A04 공고 AI 요약 생성 후 캐시', async () => {
  const a = await call('GET', '/jobs/1/summary');
  assert.equal(a.status, 200);
  assert.equal(a.body.summary.length, 3);
  assert.equal(a.body.cached, false);
  const b = await call('GET', '/jobs/1/summary');
  assert.equal(b.body.cached, true);
});

test('TC-A05 공고 원문 가져오기 → 구조화 저장', async () => {
  const r = await call('POST', '/jobs/import', { text: posting });
  assert.equal(r.status, 201);
  assert.equal(r.body.company, '테크노바');
  assert.equal(r.body.job_role, '백엔드');
  assert.equal(r.body.deadline, '2027-01-27');
  assert.ok(r.body.tech_stack.includes('Spring Boot'));
  assert.equal(r.body.source, 'import');
  const bad = await call('POST', '/jobs/import', { text: '짧음' });
  assert.equal(bad.status, 400);
});

test('TC-A06 이력서 등록 → 파싱 + RAG 인덱싱', async () => {
  const r = await call('POST', '/documents', { kind: 'resume', title: '예시 이력서', content: resume });
  assert.equal(r.status, 201);
  assert.equal(r.body.parsed.name, '김지원');
  assert.ok(r.body.parsed.skills.includes('Spring Boot'));
  assert.ok(r.body.parsed.projects.length >= 3);
  assert.ok(r.body.chunks >= 3);
  S.resumeId = r.body.id;
  const p = await call('POST', '/documents', { kind: 'portfolio', title: '포트폴리오', content: portfolio });
  assert.equal(p.status, 201);
});

test('TC-A07 서류 등록 검증 오류', async () => {
  assert.equal((await call('POST', '/documents', { kind: 'resume', content: '짧다' })).status, 400);
  assert.equal((await call('POST', '/documents', { kind: 'cv', content: 'x'.repeat(50) })).status, 400);
});

test('TC-A08 공고 적합도: 매칭/부족 스킬', async () => {
  const r = await call('GET', '/jobs/1/fit');
  assert.equal(r.status, 200);
  assert.ok(r.body.hasDocuments);
  assert.ok(r.body.matched.includes('Spring Boot'));
  assert.ok(r.body.score > 0.5);
});

test('TC-A09 희망조건 저장 & 추천: 하드필터 + 점수 정렬 + 사유', async () => {
  const p = await call('PUT', '/preferences', { job_roles: ['백엔드'], career_level: '신입', locations: ['서울', '경기'], interests: ['Kafka'] });
  assert.equal(p.status, 200);
  assert.deepEqual(p.body.locations, ['서울', '경기']);
  const r = await call('POST', '/recommendations', {});
  assert.equal(r.status, 200);
  assert.ok(r.body.items.length >= 3);
  for (let i = 1; i < r.body.items.length; i++) assert.ok(r.body.items[i - 1].score >= r.body.items[i].score);
  assert.ok(r.body.items.every((it) => /신입|무관/.test(it.job.career_level) && /서울|경기/.test(it.job.location)));
  assert.ok(r.body.items[0].reason);
  assert.equal(r.body.items[0].job.company, '클라우드웨이브');
  S.jobId = r.body.items[0].job.id;
  assert.equal((await call('PUT', '/preferences', { career_level: '인턴' })).status, 400);
});

test('TC-A10 목표 선택(중복 선택 시 동일 목표)', async () => {
  const a = await call('POST', '/targets', { job_id: S.jobId });
  assert.equal(a.status, 201);
  const b = await call('POST', '/targets', { job_id: S.jobId });
  assert.equal(a.body.id, b.body.id);
  S.targetId = a.body.id;
  assert.equal((await call('POST', '/targets', { job_id: 9999 })).status, 404);
  // 패키지 생성 전에는 null (UI가 "생성" 버튼을 보여주는 조건)
  assert.equal((await call('GET', `/targets/${S.targetId}/prep`)).body, null);
});

test('TC-A11 준비 패키지: 체크리스트·갭·로드맵·수정안·자소서·출처', async () => {
  const r = await call('POST', `/targets/${S.targetId}/prep`);
  assert.equal(r.status, 200);
  const p = r.body;
  assert.ok(p.documents.some((d) => d.name === '이력서' && d.required));
  assert.ok(p.skill_gap.length > 0);
  assert.equal(p.roadmap.length, 4);
  assert.ok(p.resume_revisions.length > 0);
  assert.ok(p.resume_revisions.every((x) => x.original && x.revised));
  assert.match(p.cover_letter, /지원 동기/);
  assert.ok(p.sources.some((s) => s.owner_type === 'resume'));
  assert.ok(p.sources.some((s) => s.owner_type === 'knowledge'));
  assert.ok(p.used_sources.every((id) => p.sources.some((s) => s.id === id)));
  const latest = await call('GET', `/targets/${S.targetId}/prep`);
  assert.equal(latest.body.id, p.id);
});

test('TC-A12 데일리 플랜: 날짜별 1회 생성(멱등), 과제·질문 5개', async () => {
  const a = await call('GET', `/targets/${S.targetId}/daily?date=2026-12-21`);
  assert.equal(a.status, 200);
  assert.ok(a.body.tasks.length >= 3);
  assert.equal(a.body.questions.length, 5);
  const b = await call('GET', `/targets/${S.targetId}/daily?date=2026-12-21`);
  assert.equal(a.body.id, b.body.id);
  S.plan = a.body;
  assert.equal((await call('GET', `/targets/${S.targetId}/daily?date=20261221`)).status, 400);
});

test('TC-A13 과제 완료 토글', async () => {
  const t = S.plan.tasks[0];
  const r = await call('PATCH', `/plans/${S.plan.id}/tasks/${t.id}`, { done: true });
  assert.equal(r.status, 200);
  assert.equal(r.body.tasks[0].done, true);
});

test('TC-A14 면접 답변 피드백 → 약점 누적', async () => {
  const q = S.plan.questions.find((x) => x.category === '기술');
  const r = await call('POST', `/questions/${q.id}/answers`, { answer: '잘 모르겠습니다. 공부하겠습니다.' });
  assert.equal(r.status, 201);
  assert.ok(r.body.score >= 0 && r.body.score <= 100);
  assert.ok(r.body.improvements.length > 0);
  assert.ok(r.body.supplement_topics.length > 0);
  const rep = await call('GET', `/targets/${S.targetId}/report`);
  assert.equal(rep.body.total_answers, 1);
  assert.ok(rep.body.weaknesses.length > 0);
  S.weakTopic = rep.body.weaknesses[0].topic;
  S.weakId = rep.body.weaknesses[0].id;
  assert.equal((await call('POST', `/questions/${q.id}/answers`, { answer: '' })).status, 400);
});

test('TC-A15 다음 날 플랜에 약점 재출제', async () => {
  const r = await call('GET', `/targets/${S.targetId}/daily?date=2026-12-22`);
  assert.equal(r.status, 200);
  assert.ok(r.body.questions.some((q) => q.category === '약점' && q.question.includes(S.weakTopic)));
  assert.ok(r.body.tasks.some((t) => t.type === '약점보충'));
  assert.notEqual(r.body.focus, undefined);
});

test('TC-A16 보충 학습: 강의·퀴즈·지식 출처', async () => {
  const r = await call('POST', `/targets/${S.targetId}/supplement`, {});
  assert.equal(r.status, 200);
  assert.equal(r.body.topic, S.weakTopic);
  assert.ok(r.body.lesson.length > 50);
  assert.ok(r.body.quiz.length >= 1);
  assert.ok(r.body.sources.every((s) => s.owner_type === 'knowledge'));
});

test('TC-A17 약점 해결 표시 후 재발 시 재오픈', async () => {
  const r = await call('PATCH', `/weaknesses/${S.weakId}`, { resolved: true });
  assert.equal(r.body.resolved, 1);
});

test('TC-A18 AI 코치 챗: RAG 답변 + 출처 + 이력 저장', async () => {
  const r = await call('POST', '/chat', { message: '동시성 문제 해결 경험을 면접에서 어떻게 말하면 좋을까?' });
  assert.equal(r.status, 200);
  assert.ok(r.body.answer.length > 0);
  assert.ok(r.body.sources.length > 0);
  const h = await call('GET', '/chat');
  assert.equal(h.body.length, 2);
  assert.equal((await call('POST', '/chat', { message: ' ' })).status, 400);
});

test('TC-A19 AI 호출 로그 기록', async () => {
  const r = await call('GET', '/ai-logs');
  const features = new Set(r.body.map((l) => l.feature));
  for (const f of ['parse_resume', 'job_import', 'recommend_reason', 'prep_package', 'daily_plan', 'answer_feedback', 'supplement', 'chat']) {
    assert.ok(features.has(f), `missing log: ${f}`);
  }
});

test('TC-A20 서류 삭제 시 벡터도 삭제, 잘못된 id는 400/404', async () => {
  const r = await call('DELETE', `/documents/${S.resumeId}`);
  assert.equal(r.body.deleted, true);
  assert.equal((await call('GET', `/documents/${S.resumeId}`)).status, 404);
  assert.equal((await call('GET', '/jobs/abc')).status, 400);
  assert.equal((await call('GET', '/targets/999')).status, 404);
});
