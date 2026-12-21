// 예시 이력서/포트폴리오를 등록하고 전체 플로우를 실행해 결과를 examples/results/ 에 저장한다.
// 사용: npm run demo            (AI_MODE는 .env 또는 환경변수, 기본 auto)
//       AI_MODE=mock npm run demo
import fs from 'node:fs';
import path from 'node:path';
import { createContext } from '../src/server.js';
import { ROOT } from '../src/config.js';
import * as docs from '../src/services/documents.js';
import * as jobs from '../src/services/jobs.js';
import * as rec from '../src/services/recommend.js';
import * as prep from '../src/services/prep.js';
import * as daily from '../src/services/daily.js';
import * as iv from '../src/services/interview.js';
import * as chat from '../src/services/chat.js';

const OUT = path.join(ROOT, 'examples', 'results');
fs.mkdirSync(OUT, { recursive: true });
const read = (f) => fs.readFileSync(path.join(ROOT, 'examples', f), 'utf8');
const save = (name, obj) => fs.writeFileSync(path.join(OUT, name), JSON.stringify(obj, null, 2), 'utf8');
// DEMO_DB=경로 를 주면 결과를 파일 DB에 남겨 UI로 열어볼 수 있다 (보고서 화면 캡처용)
if (process.env.DEMO_DB) for (const f of [process.env.DEMO_DB, `${process.env.DEMO_DB}-wal`, `${process.env.DEMO_DB}-shm`]) fs.rmSync(f, { force: true });
const ctx = createContext({ dbPath: process.env.DEMO_DB || ':memory:' });
const md = [];
const h = (s) => md.push(`\n## ${s}\n`);
const p = (s = '') => md.push(s);

console.log('▶ 데모 실행 (요청 AI 모드:', ctx.cfg.aiMode, ')');

// 1. 서류 등록
const resume = await docs.createDocument(ctx, { kind: 'resume', title: '김지원 이력서(예시)', content: read('sample_resume.md') });
const portfolio = await docs.createDocument(ctx, { kind: 'portfolio', title: '동네장터 포트폴리오(예시)', content: read('sample_portfolio.md') });
save('01_resume_parsed.json', { resume: resume.parsed, portfolio: portfolio.parsed, chunks: { resume: resume.chunks, portfolio: portfolio.chunks } });
const mode = () => ctx.llm.mode;
p(`# JobPrep AI 데모 결과\n\n- 생성일: ${new Date().toLocaleString('ko-KR')}\n- 입력: [sample_resume.md](../sample_resume.md), [sample_portfolio.md](../sample_portfolio.md), [sample_job_posting.txt](../sample_job_posting.txt)`);
h('1. 이력서 AI 파싱 (FR-2)');
p(`모드: **${resume.mode}** · 청크: 이력서 ${resume.chunks}개, 포트폴리오 ${portfolio.chunks}개\n`);
p(`- 이름: ${resume.parsed.name} / 전형: ${resume.parsed.career_level} / 경력: ${resume.parsed.years}년`);
p(`- 기술 스택: ${resume.parsed.skills.join(', ')}`);
p(`- 프로젝트:`);
for (const pr of resume.parsed.projects) p(`  - **${pr.name}** (${pr.period}) — ${(pr.tech || []).join(', ')}\n    - 성과: ${(pr.achievements || []).join(' / ')}`);

// 2. 공고 원문 가져오기
const imported = await jobs.importJob(ctx, { text: read('sample_job_posting.txt') });
save('02_job_import.json', imported);
h('2. 공고 원문 → AI 구조화 (FR-1.4)');
p(`모드: **${imported.mode}**\n`);
p(`| 항목 | 추출 결과 |\n|---|---|`);
for (const [k, v] of Object.entries({ 회사: imported.company, 공고명: imported.title, 직군: imported.job_role, 전형: imported.career_level, 근무지: imported.location, 마감: imported.deadline, 기술스택: imported.tech_stack.join(', '), 자격요건: imported.requirements.join('<br>'), 우대: imported.preferred.join('<br>'), 제출서류: imported.documents.join(', ') })) p(`| ${k} | ${v} |`);

// 3. 의미 검색
const sem = await jobs.searchJobs(ctx, { q: '쿠버네티스와 카프카를 쓰는 서버 개발', semantic: true });
save('03_semantic_search.json', sem.slice(0, 5));
h('3. 자연어 의미 검색 (FR-1.2)');
p('질의: "쿠버네티스와 카프카를 쓰는 서버 개발"\n');
sem.slice(0, 5).forEach((j, i) => p(`${i + 1}. ${j.company} · ${j.title} (유사도 ${j.semantic_score.toFixed(3)})`));

// 4. 희망조건 + 추천
docs.savePreferences(ctx, { job_roles: ['백엔드'], career_level: '신입', locations: ['서울', '경기'], interests: ['Kafka'] });
const recs = await rec.recommend(ctx, {});
save('04_recommendations.json', recs);
h('4. 희망조건 기반 추천 (FR-3)');
p(`조건: 백엔드 / 신입 / 서울·경기 / 관심기술 Kafka → 전체 ${recs.total_jobs}건 중 ${recs.filtered}건 일치 · 사유 모드 **${recs.mode}**\n`);
p('| 순위 | 공고 | 점수 | 스킬 | 의미 | 매칭 | 부족 |\n|---|---|---|---|---|---|---|');
for (const it of recs.items) p(`| ${it.rank} | ${it.job.company} · ${it.job.title} | ${Math.round(it.score * 100)}% | ${Math.round(it.skill_score * 100)}% | ${it.semantic_score} | ${it.matched.join(', ')} | ${it.missing.join(', ')} |`);
p('');
for (const it of recs.items.filter((x) => x.reason)) p(`- **${it.job.company}**: ${it.reason}`);

// 5. 목표 선택 + 준비 패키지
const top = recs.items[0];
const target = prep.createTarget(ctx, top.job.id);
const pkg = await prep.generatePrep(ctx, target.id);
save('05_prep_package.json', pkg);
h(`5. 준비 패키지 — ${top.job.company} · ${top.job.title} (FR-4)`);
p(`모드: **${pkg.mode}** · RAG 근거 ${pkg.sources.length}개 (사용: ${pkg.used_sources.join(', ')})\n`);
p('### 5-1. 서류 체크리스트');
for (const d of pkg.documents) p(`- [ ] **${d.name}** ${d.required ? '(필수)' : '(권장)'} — ${d.tips}`);
p('\n### 5-2. 기술 갭 분석\n| 기술 | 상태 | 우선순위 | 근거 |\n|---|---|---|---|');
for (const g of pkg.skill_gap) p(`| ${g.skill} | ${g.status} | ${g.priority} | ${g.reason} |`);
p('\n### 5-3. 학습 로드맵');
for (const w of pkg.roadmap) p(`- **${w.week}주차 ${w.theme}**: ${w.tasks.join(' / ')}`);
p('\n### 5-4. 맞춤 이력서 수정안');
for (const r of pkg.resume_revisions) p(`- [${r.section}] ${r.source ? `(${r.source})` : ''}\n  - 원문: ${r.original}\n  - 수정: **${r.revised}**\n  - 이유: ${r.reason}`);
p('\n### 5-5. 자기소개서 초안\n');
p(pkg.cover_letter.replace(/^## /gm, '#### '));
p('\n### 5-6. 근거 출처 (RAG)\n| ID | 출처 | 유사도 |\n|---|---|---|');
for (const s of pkg.sources) p(`| ${s.id} | ${s.label} | ${s.score} |`);

// 6. 데일리 플랜 (Day1)
const d1 = daily.today();
const d2 = (() => { const d = new Date(Date.now() + 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })();
const plan1 = await daily.getOrCreateDaily(ctx, target.id, d1);
h(`6. 데일리 코치 — ${d1} (FR-5)`);
p(`모드: **${plan1.mode}** · 집중 기술: **${plan1.focus}**\n\n**오늘의 과제**`);
for (const t of plan1.tasks) p(`- [ ] (${t.type}, ${t.minutes}분) **${t.title}** — ${t.detail}`);
p('\n**오늘의 면접 질문**');
plan1.questions.forEach((q, i) => p(`${i + 1}. [${q.category}] ${q.question}`));

// 7. 면접 연습 피드백 (약한 답변 → 개선 답변)
const q1 = plan1.questions.find((q) => q.category === '기술') || plan1.questions[0];
const weak = '잘 모르겠지만 공부한 적은 있습니다. 상황에 따라 다르게 쓰면 될 것 같습니다.';
const fb1 = await iv.submitAnswer(ctx, q1.id, weak);
const qp = plan1.questions.find((q) => q.category === '프로젝트') || plan1.questions[2];
// 생성된 질문 주제에 맞는 STAR 답변 선택 (이력서·포트폴리오의 실제 사실만 사용)
const redisAnswer = `결론부터 말씀드리면, 동네장터 메인 페이지의 인기 상품 조회 API에 Redis 캐시를 적용해 응답시간을 420ms에서 95ms로 77% 개선했습니다.
상황: 베타 사용자가 늘면서 메인 페이지 인기 상품 조회가 420ms까지 느려졌고 DB CPU 사용률이 60%에 달했습니다.
과제: 백엔드 리드로서 DB 부하를 줄이고 응답시간을 100ms 이하로 낮추는 것이 목표였습니다.
행동: 조회가 많고 변경이 적은 데이터라 Cache-Aside 패턴을 선택했고, Redis(ElastiCache)에 TTL 5분으로 저장했습니다. 상품 수정 시에는 캐시를 무효화해 정합성을 지켰습니다.
결과: 응답시간 95ms(77% 개선), DB CPU 사용률은 60%에서 25%로 낮아졌습니다. 이 경험을 살려 클라우드웨이브의 주문·재고 API 성능 개선에도 기여하고 싶습니다.`;
const testAnswer = `결론부터 말씀드리면, 스터디메이트 프로젝트에서 JUnit5로 단위 테스트 120개를 작성해 테스트 커버리지 78%를 달성했고, 이 습관을 동네장터의 CI/CD에 연결했습니다.
상황: 스터디메이트는 스터디 모집·출석 기능을 빠르게 추가하면서 기존 기능이 깨지는 회귀 문제가 잦았습니다.
과제: 기능 추가 속도를 유지하면서 회귀를 배포 전에 잡는 것이 목표였습니다.
행동: 서비스 계층의 핵심 규칙(모집 인원, 출석 판정)을 JUnit5 단위 테스트로 고정하고, 경계값 케이스부터 작성했습니다. 이후 동네장터에서는 GitHub Actions 파이프라인에 테스트 단계를 넣어 실패 시 배포가 멈추게 했습니다.
결과: 단위 테스트 120개, 커버리지 78%를 확보했고, 동네장터 배포 시간은 30분에서 5분으로 줄었습니다. 클라우드웨이브의 작게 자주 배포하는 문화에서도 테스트로 안전하게 배포하는 개발자가 되겠습니다.`;
const jpaAnswer = `결론부터 말씀드리면, 스터디메이트 프로젝트에서 JPA N+1 문제를 fetch join으로 해결해 목록 조회 쿼리 수를 51개에서 2개로 줄였습니다.
상황: 스터디 목록 화면에서 연관된 멤버를 지연 로딩하면서 목록 1회 조회에 쿼리가 51개 발생했습니다.
과제: 화면 응답 속도를 높이고 DB 부하를 줄여야 했습니다.
행동: 쿼리 로그로 N+1을 확인한 뒤 목록 조회 전용 JPQL에 fetch join을 적용했고, 페이징이 필요한 화면은 별도 조회로 분리했습니다.
결과: 쿼리 수가 51개에서 2개로 감소했습니다. 클라우드웨이브의 주문·재고 API에서도 JPA 쿼리를 점검하는 습관으로 성능에 기여하겠습니다.`;
const strong = /redis|캐시/i.test(qp.question) ? redisAnswer
  : /테스트|junit|ci\/?cd|배포/i.test(qp.question) ? testAnswer
  : /jpa|n\+1|쿼리|성능/i.test(qp.question) ? jpaAnswer
  : `결론부터 말씀드리면, 동네장터 프로젝트에서 동시 주문으로 인한 재고 초과 판매 문제를 비관적 락으로 해결했습니다.
상황: 한정 수량 이벤트 상품에 동시 주문이 몰리면서 재고가 음수가 되는 문제가 발생했습니다.
과제: 백엔드 리드로서 데이터 정합성을 보장하면서도 응답시간을 유지해야 했습니다.
행동: 원인은 재고 조회와 차감 사이의 Race Condition이었고, 낙관적 락과 비관적 락을 동시 100요청 부하 테스트로 비교했습니다. 충돌이 잦은 이벤트 특성상 SELECT FOR UPDATE 기반 비관적 락을 선택하고, MySQL 트랜잭션 범위를 최소화했습니다.
결과: 초과 판매 0건을 달성했고 평균 응답시간 180ms를 유지했습니다. 이 경험을 바탕으로 결제·주문처럼 정합성이 중요한 Spring Boot 서비스에서도 기여하고 싶습니다.`;
const fb2 = await iv.submitAnswer(ctx, qp.id, strong);
save('06_daily_and_feedback.json', { plan1, feedback_weak: fb1, feedback_strong: fb2 });
h('7. 면접 연습 & AI 피드백 (FR-6)');
for (const [label, q, a, fb] of [['약한 답변', q1, weak, fb1], ['STAR 답변', qp, strong, fb2]]) {
  p(`### ${label} — ${fb.score}점 (모드 ${fb.mode})\n**Q.** ${q.question}\n\n> ${a.replace(/\n/g, '\n> ')}\n`);
  p(`- 루브릭: ${Object.entries(fb.rubric).map(([k, v]) => `${k} ${v}/5`).join(' · ')}`);
  p(`- 강점: ${fb.strengths.join(' / ') || '-'}`);
  p(`- 개선점: ${fb.improvements.join(' / ')}`);
  p(`- 보충 주제: ${fb.supplement_topics.join(', ') || '없음'}`);
  p(`- 모범답안: ${fb.model_answer}\n`);
}

// 8. 다음 날 플랜: 약점 재출제 확인
const plan2 = await daily.getOrCreateDaily(ctx, target.id, d2);
const rep = iv.report(ctx, target.id);
h(`8. 다음 날(${d2}) 플랜 — 약점 반영 확인 (FR-5.2, FR-6.4)`);
p(`누적 약점: ${rep.weaknesses.map((w) => `${w.topic}(x${w.count})`).join(', ') || '없음'}\n`);
p(`집중 기술: **${plan2.focus}**`);
for (const t of plan2.tasks) p(`- (${t.type}) ${t.title}`);
plan2.questions.forEach((q, i) => p(`${i + 1}. [${q.category}] ${q.question}`));

// 9. 보충 학습
let supp = null;
if (rep.weaknesses.length) {
  supp = await iv.supplement(ctx, target.id);
  h(`9. 보충 학습 — "${supp.topic}" (FR-6.5)`);
  p(`모드: **${supp.mode}** · 출처: ${supp.used_sources.map((id) => supp.sources.find((s) => s.id === id)?.label).filter(Boolean).join(', ')}\n`);
  p(supp.lesson.replace(/^## /gm, '#### ').replace(/^### /gm, '##### '));
  p('\n**퀴즈**');
  supp.quiz.forEach((q, i) => p(`${i + 1}. ${q.q}\n   - 보기: ${q.choices.join(' / ')}\n   - 정답: ${q.choices[q.answer_index]} — ${q.explanation}`));
}

// 10. AI 코치 챗
const c = await chat.chat(ctx, '트랜잭션 격리수준 질문이 나오면 내 프로젝트 경험과 연결해서 어떻게 답하면 좋을까?');
save('07_supplement_and_chat.json', { plan2, report: rep, supplement: supp, chat: c });
h('10. AI 코치 챗 (FR-7)');
p(`**Q.** 트랜잭션 격리수준 질문이 나오면 내 프로젝트 경험과 연결해서 어떻게 답하면 좋을까?\n`);
p(c.answer);
p(`\n출처: ${c.sources.map((s) => `${s.id} ${s.label}`).join(', ')}`);

h('AI 호출 로그');
const logs = ctx.db.prepare('SELECT feature, mode, model, latency_ms, input_tokens, output_tokens FROM ai_logs ORDER BY id').all();
p('| 기능 | 모드 | 모델 | 지연(ms) | 입력토큰 | 출력토큰 |\n|---|---|---|---|---|---|');
for (const l of logs) p(`| ${l.feature} | ${l.mode} | ${l.model} | ${l.latency_ms} | ${l.input_tokens ?? '-'} | ${l.output_tokens ?? '-'} |`);
md.splice(1, 0, `- 실효 AI 모드: **${mode()}** (LLM ${ctx.llm.status().modelId} · 임베딩 ${ctx.llm.status().embedModelId})${ctx.llm.lastError ? `\n- Bedrock 오류로 Mock 대체: \`${ctx.llm.lastError}\`` : ''}${mode() === 'mock' ? '\n\n> Mock 모드 결과는 규칙·템플릿 기반입니다. Bedrock 자격증명을 설정하고 `npm run demo`를 다시 실행하면 LLM이 생성한 결과로 갱신됩니다.' : ''}`);

fs.writeFileSync(path.join(OUT, 'DEMO_RESULT.md'), md.join('\n') + '\n', 'utf8');
console.log(`✔ 완료 → examples/results/DEMO_RESULT.md (실효 모드: ${mode()})`);
