import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractJson } from '../src/ai/json.js';
import { maskPII } from '../src/ai/mask.js';
import { extractSkills, matchSkills, normalizeSkills } from '../src/ai/skills.js';
import { chunkText } from '../src/rag/chunk.js';
import { mockEmbed, cosine } from '../src/rag/embed.js';
import { mockParseResume } from '../src/services/documents.js';
import { mockImport, careerMatches, locationMatches, roleMatches, jobSkills, guessRole } from '../src/services/jobs.js';
import { mockFeedback } from '../src/services/interview.js';
import { LLM } from '../src/ai/llm.js';
import { openDb } from '../src/db.js';

test('TC-U01 extractJson: 코드펜스/앞뒤 설명이 있어도 JSON 추출', () => {
  assert.deepEqual(extractJson('설명입니다\n```json\n{"a":1,"b":[1,2]}\n```\n끝'), { a: 1, b: [1, 2] });
  assert.deepEqual(extractJson('결과: {"s":"중괄호 } 포함","n":{"x":2}} 이후 텍스트'), { s: '중괄호 } 포함', n: { x: 2 } });
  assert.throws(() => extractJson('JSON 없음'));
});

test('TC-U02 maskPII: 이메일·전화번호 마스킹', () => {
  const out = maskPII('메일 a.b@example.com 전화 010-1234-5678');
  assert.ok(!out.includes('example.com') && !out.includes('5678'));
  assert.match(out, /\[이메일\].*\[전화번호\]/);
});

test('TC-U03 스킬 추출·정규화 (한글 별칭, Java/JavaScript 구분)', () => {
  const s = extractSkills('자바스크립트와 스프링 부트, 쿠버네티스(k8s), MySQL 사용');
  assert.ok(s.includes('JavaScript') && s.includes('Spring Boot') && s.includes('Kubernetes') && s.includes('MySQL'));
  assert.ok(!s.includes('Java'));
  assert.deepEqual(normalizeSkills(['k8s', 'Kubernetes', 'postgres']), ['Kubernetes', 'PostgreSQL']);
});

test('TC-U04 matchSkills: 매칭/부족/점수', () => {
  const m = matchSkills(['Java', 'Spring Boot'], ['Java', 'Spring Boot', 'Kafka', 'MySQL'], ['Redis']);
  assert.deepEqual(m.matched, ['Java', 'Spring Boot']);
  assert.deepEqual(m.missing, ['Kafka', 'MySQL']);
  assert.ok(m.score > 0.4 && m.score < 0.5);
});

test('TC-U05 jobSkills: "A 또는 B" 택1 요건은 하나만 보유해도 충족', () => {
  const job = { tech_stack: ['Java', 'Kotlin', 'MySQL'], requirements: ['Java 또는 Kotlin 개발 경험'], preferred: [] };
  assert.ok(jobSkills(job).need.includes('Kotlin'));
  assert.ok(!jobSkills(job, ['Java']).need.includes('Kotlin'));
});

test('TC-U06 chunkText: 헤딩 경로 보존, 최대 길이 분할', () => {
  const md = '# 이력서\n## 프로젝트\n### 동네장터\n- 성과 A\n- 성과 B\n## 교육\n' + '긴 문장입니다. '.repeat(120);
  const chunks = chunkText(md, { maxLen: 300 });
  assert.ok(chunks.some((c) => c.startsWith('[이력서 > 프로젝트 > 동네장터]')));
  assert.ok(chunks.filter((c) => c.startsWith('[이력서 > 교육]')).length >= 2);
  assert.ok(chunks.every((c) => c.length <= 300 + 120));
});

test('TC-U07 mockEmbed: 결정론적·정규화·의미 유사도', () => {
  const a = mockEmbed('Spring Boot 백엔드 API 개발');
  assert.deepEqual(a, mockEmbed('Spring Boot 백엔드 API 개발'));
  assert.ok(Math.abs(cosine(a, a) - 1) < 1e-6);
  const near = cosine(a, mockEmbed('스프링 부트로 REST API 서버 개발'));
  const far = cosine(a, mockEmbed('피그마로 모바일 UI 디자인'));
  assert.ok(near > far, `near=${near} far=${far}`);
});

test('TC-U08 mockParseResume: 이름·전형·스킬·프로젝트 성과 추출', () => {
  const p = mockParseResume('# 홍길동 이력서\n## 기술\n- Java, Spring Boot\n## 프로젝트\n### 쇼핑몰\n- 기간: 2025.01 ~ 2025.03\n- Redis 캐시로 응답 50% 개선\n## 자격증\n- 정보처리기사');
  assert.equal(p.name, '홍길동');
  assert.equal(p.career_level, '신입');
  assert.ok(p.skills.includes('Redis'));
  assert.equal(p.projects[0].name, '쇼핑몰');
  assert.equal(p.projects[0].period, '2025.01 ~ 2025.03');
  assert.match(p.projects[0].achievements[0], /50%/);
  assert.deepEqual(p.certificates, ['정보처리기사']);
});

test('TC-U09 mockImport: 공고 원문 구조화', () => {
  const j = mockImport('[에이비씨] 신입 프론트엔드 개발자 채용\n회사명: 에이비씨\n근무지: 서울 강남구\n자격 요건\n- React, TypeScript 경험\n우대 사항\n- Next.js\n제출 서류\n- 이력서\n접수 마감: 2027.02.03');
  assert.equal(j.company, '에이비씨');
  assert.equal(j.job_role, '프론트엔드');
  assert.equal(j.career_level, '신입');
  assert.equal(j.deadline, '2027-02-03');
  assert.deepEqual(j.requirements, ['React, TypeScript 경험']);
  assert.deepEqual(j.documents, ['이력서']);
  assert.equal(guessRole('Airflow 데이터 파이프라인'), '데이터 엔지니어');
});

test('TC-U10 하드필터: 전형·근무지·직군 매칭', () => {
  assert.ok(careerMatches('신입/경력', '신입'));
  assert.ok(!careerMatches('경력', '신입'));
  assert.ok(locationMatches('경기 성남시 분당구(판교)', ['경기']));
  assert.ok(locationMatches('서울 성동구 / 원격 혼합', ['원격']));
  assert.ok(!locationMatches('부산 해운대구', ['서울']));
  assert.ok(roleMatches('풀스택', ['백엔드']));
  assert.ok(!roleMatches('모바일', ['백엔드']));
});

test('TC-U11 mockFeedback: 구체적 STAR 답변이 짧은 답변보다 높은 점수', () => {
  const job = { company: '테스트', tech_stack: ['Java', 'MySQL'] };
  const q = { category: '기술', question: 'MySQL 트랜잭션 격리수준을 설명해 주세요.' };
  const weak = mockFeedback(q, '잘 모르겠습니다.', job);
  const strong = mockFeedback(q, '결론부터 말하면 MySQL InnoDB 기본 격리수준은 REPEATABLE READ입니다. 상황: 주문 프로젝트에서 동시 주문 문제가 있었고, 행동: 격리수준과 Lock을 비교 테스트했습니다. 결과: 정합성 오류 0건, 응답시간 180ms 유지. Java Spring 트랜잭션 범위도 최소화했습니다. MVCC 스냅샷으로 일관된 읽기를 보장합니다.', job);
  assert.ok(strong.score > weak.score + 30, `${strong.score} vs ${weak.score}`);
  assert.ok(weak.supplement_topics.length > 0);
  assert.equal(Object.keys(weak.rubric).length, 4);
});

test('TC-U12 LLM auto 모드: Bedrock 오류 시 Mock 대체 + 로그', async () => {
  const db = openDb(':memory:');
  const llm = new LLM({ aiMode: 'auto', region: 'us-east-1', modelId: 'x', embedModelId: 'y' }, db);
  llm.provider = { converse: async () => { const e = new Error('no creds'); e.name = 'CredentialsProviderError'; throw e; } };
  const r = await llm.json({ feature: 't', prompt: 'p', mock: () => ({ ok: 1 }) });
  assert.equal(r.mode, 'mock');
  assert.deepEqual(r.data, { ok: 1 });
  assert.equal(llm.mode, 'mock');
  assert.equal(db.prepare("SELECT COUNT(*) c FROM ai_logs WHERE error IS NOT NULL").get().c, 1);
});

test('TC-U14 LLM: max_tokens로 잘리면 재시도 시 토큰 예산 증가', async () => {
  const db = openDb(':memory:');
  const llm = new LLM({ aiMode: 'bedrock', region: 'us-east-1', modelId: 'x', embedModelId: 'y' }, db);
  const seen = [];
  llm.provider = { converse: async ({ maxTokens }) => (seen.push(maxTokens), seen.length === 1
    ? { text: '{"lesson":"잘린 응답', usage: {}, stopReason: 'max_tokens' }
    : { text: '{"lesson":"ok"}', usage: {}, stopReason: 'end_turn' }) };
  const r = await llm.json({ feature: 't', prompt: 'p', maxTokens: 1000, mock: () => ({}) });
  assert.deepEqual(r.data, { lesson: 'ok' });
  assert.deepEqual(seen, [1000, 1800]);
});

test('TC-U13 LLM: JSON 파싱 실패 시 1회 재시도 후 성공', async () => {
  const db = openDb(':memory:');
  const llm = new LLM({ aiMode: 'bedrock', region: 'us-east-1', modelId: 'x', embedModelId: 'y' }, db);
  let calls = 0;
  llm.provider = { converse: async () => ({ text: ++calls === 1 ? '죄송합니다 JSON이 아닙니다' : '{"v":2}', usage: { inputTokens: 5, outputTokens: 3 } }) };
  const r = await llm.json({ feature: 't', prompt: 'p', mock: () => ({}) });
  assert.equal(calls, 2);
  assert.deepEqual(r.data, { v: 2 });
  assert.equal(r.mode, 'bedrock');
});
