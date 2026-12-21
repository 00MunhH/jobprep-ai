import { pj, sj, getJob } from '../db.js';
import { SYSTEM_COACH } from '../ai/llm.js';
import { extractSkills } from '../ai/skills.js';
import { buildContext } from '../rag/store.js';
import { httpError } from './documents.js';
import { requireTarget, labeler } from './prep.js';
import { searchMyDocs } from './scope.js';

const RUBRIC = ['구체성', '논리구조', '기술정확성', '직무연관성'];

/** FR-6.1~6.4 답변 제출 → 피드백 → 약점 누적 */
export async function submitAnswer(ctx, questionId, answer) {
  if (!answer || answer.trim().length < 5) throw httpError(400, '답변을 5자 이상 입력하세요.');
  const q = ctx.db.prepare('SELECT * FROM interview_questions WHERE id=?').get(questionId);
  if (!q) throw httpError(404, '질문을 찾을 수 없습니다.');
  const { job } = requireTarget(ctx, q.target_id);
  // RAG: 질문과 관련된 내 이력서/포트폴리오 근거 → 모범답안이 실제 경험·수치를 쓰도록
  const evidence = await searchMyDocs(ctx, q.question, 3);

  const { data, mode } = await ctx.llm.json({
    feature: 'answer_feedback',
    system: SYSTEM_COACH,
    maxTokens: 1500,
    temperature: 0.3,
    prompt: `${job.company} ${job.title} 면접 상황입니다. 지원자 답변을 평가하세요.
루브릭(각 1~5 정수, 5 초과 금지): 구체성(수치·사례), 논리구조(STAR/두괄식), 기술정확성(개념 오류 여부), 직무연관성(공고와의 연결)
질문과 무관한 답변이면 모든 항목을 낮게 주세요. supplement_topics는 보충 학습이 필요한 구체적 개념명 1~3개(예: "트랜잭션 격리수준").
model_answer는 아래 [지원자 이력 근거]에 있는 사실·수치만 사용하세요(근거에 없는 수치는 "[수치]"로 표기).

[질문 - ${q.category}] ${q.question}
[질문 의도] ${q.intent || '-'}
[공고 기술] ${job.tech_stack.join(', ')}
[지원자 이력 근거]
${evidence.map((h) => h.text).join('\n---\n') || '(없음)'}
[답변]
${answer.slice(0, 4000)}

JSON: {"score":0,"rubric":{"구체성":0,"논리구조":0,"기술정확성":0,"직무연관성":0},"strengths":[""],"improvements":[""],
"model_answer":"모범 답안(5~8문장)","supplement_topics":[""]}`,
    validate: (o) => typeof o?.score === 'number' && o.rubric,
    mock: () => mockFeedback(q, answer, job),
  });
  normalizeFeedback(data);
  const r = ctx.db.prepare('INSERT INTO practice_answers(question_id, answer, score, feedback_json, mode) VALUES (?,?,?,?,?)')
    .run(questionId, answer, data.score, sj(data), mode);

  // 약점 누적 (UPSERT, 해결됐던 주제가 다시 나오면 재오픈)
  const up = ctx.db.prepare(`INSERT INTO weaknesses(target_id, topic) VALUES (?, ?)
    ON CONFLICT(target_id, topic) DO UPDATE SET count = count + 1, resolved = 0, last_seen = datetime('now','localtime')`);
  if (data.score < 85) for (const t of (data.supplement_topics || []).slice(0, 3)) if (t?.trim()) up.run(q.target_id, t.trim());

  return { id: Number(r.lastInsertRowid), question: q, mode, ...data };
}

/**
 * LLM 피드백 정규화: 루브릭은 1~5 정수, 총점은 루브릭 합계의 100점 환산으로 일치시킨다.
 * 범위를 벗어난 항목(예: 10/5)은 신뢰할 수 없으므로 LLM 총점 수준(score/20)으로 대체.
 */
export function normalizeFeedback(data) {
  const llmScore = Math.max(0, Math.min(100, Math.round(Number(data.score) || 0)));
  const rubric = {};
  for (const k of RUBRIC) {
    const v = Number(data.rubric?.[k]);
    rubric[k] = Number.isFinite(v) && v >= 1 && v <= 5 ? Math.round(v) : Math.max(1, Math.min(5, Math.round(llmScore / 20)));
  }
  data.rubric = rubric;
  data.score = Math.round((Object.values(rubric).reduce((a, b) => a + b, 0) / 20) * 100);
  data.strengths ||= [];
  data.improvements ||= [];
  data.supplement_topics ||= [];
  return data;
}

export function mockFeedback(q, answer, job) {
  const a = answer.trim();
  const len = a.length;
  const qSkills = extractSkills(q.question);
  const aSkills = extractSkills(a);
  const jobSk = job.tech_stack;
  const hasNumber = /\d+\s*(%|배|ms|초|건|명|개|만|TPS|tps|분)/.test(a);
  const starHits = ['상황', '문제', '목표', '과제', '역할', '행동', '해결', '결과', '배운', '그래서', '결과적으로', '때문에'].filter((w) => a.includes(w)).length;
  const techTerms = (a.match(/[A-Za-z][A-Za-z+#.]{2,}/g) || []).length;

  const s1 = clamp(1 + (len > 150) + (len > 350) + (hasNumber ? 2 : 0));
  const s2 = clamp(1 + Math.min(3, starHits) + (/첫째|먼저|결론/.test(a) ? 1 : 0));
  const s3 = clamp(q.category === '인성' ? 3 + (len > 200) : 1 + Math.min(2, techTerms / 3) + (qSkills.every((s) => aSkills.includes(s)) && qSkills.length ? 1 : 0) + (len > 250));
  const s4 = clamp(1 + Math.min(3, aSkills.filter((s) => jobSk.includes(s)).length) + (a.includes(job.company) ? 1 : 0));
  const rubric = { 구체성: s1, 논리구조: s2, 기술정확성: Math.round(s3), 직무연관성: s4 };
  const score = Math.round((Object.values(rubric).reduce((x, y) => x + y, 0) / 20) * 100);

  const strengths = [];
  const improvements = [];
  if (hasNumber) strengths.push('수치로 성과를 표현해 설득력이 있습니다.'); else improvements.push('성과를 수치(응답시간, 처리량, 비율 등)로 표현하세요.');
  if (starHits >= 3) strengths.push('상황-행동-결과 흐름이 드러납니다.'); else improvements.push('STAR(상황→과제→행동→결과) 순서로 구조화하고 결론을 먼저 말하세요.');
  if (rubric.기술정확성 >= 4) strengths.push('기술 용어를 정확히 사용했습니다.'); else if (q.category !== '인성') improvements.push(`${qSkills[0] || '핵심 개념'}의 동작 원리와 트레이드오프를 근거로 설명하세요.`);
  if (rubric.직무연관성 >= 4) strengths.push('공고 기술 스택과 경험을 잘 연결했습니다.'); else improvements.push(`${job.company}의 기술 스택(${jobSk.slice(0, 3).join(', ')})과 경험을 연결해 보세요.`);
  if (len < 100) improvements.unshift('답변이 짧습니다. 1분(약 300자) 분량으로 구체 사례를 덧붙이세요.');

  const supplement_topics = [];
  if (rubric.기술정확성 <= 3 && q.category !== '인성') supplement_topics.push(...(qSkills.length ? qSkills.map((s) => `${s} 핵심 원리`) : [conceptOf(q.question)]));
  if (rubric.논리구조 <= 2) supplement_topics.push('STAR 기법 답변 구조화');
  if (rubric.구체성 <= 2) supplement_topics.push('성과 수치화 표현');

  const model_answer = ['인성', '프로젝트', '기업'].includes(q.category)
    ? `(결론) 저는 [핵심 메시지]라고 생각합니다. (상황) [프로젝트/팀 상황]에서 [문제]가 있었습니다. (행동) 저는 [구체 행동 1, 2]를 했습니다. (결과) 그 결과 [수치 성과]를 얻었고, [배운 점]을 ${job.company}에서도 적용하겠습니다.`
    : `(결론) ${conceptOf(q.question)}의 핵심은 [한 문장 정의]입니다. (원리) 내부적으로 [동작 원리]로 동작하며, [장점]과 [단점/트레이드오프]가 있습니다. (경험) 실제로 [프로젝트]에서 [문제]를 겪었고 [해결책]을 적용해 [수치 성과]를 얻었습니다. (연결) ${job.company}의 ${jobSk[0] || '서비스'} 환경에서도 이 경험을 활용하겠습니다.`;
  return { score, rubric, strengths: strengths.slice(0, 3), improvements: improvements.slice(0, 4), model_answer, supplement_topics: [...new Set(supplement_topics)].slice(0, 3) };
}
const clamp = (n) => Math.max(1, Math.min(5, Math.round(n)));
const conceptOf = (question) => (question.match(/^(.{2,25}?)(?:이|가|은|는|을|를|의|에서|과|와)\s/) || [, question.slice(0, 15)])[1].replace(/["“”]/g, '').trim();

/** FR-6.6 리포트 */
export function report(ctx, targetId) {
  requireTarget(ctx, targetId);
  const answers = ctx.db.prepare(`SELECT a.id, a.score, a.created_at, q.category, q.question, p.plan_date
    FROM practice_answers a JOIN interview_questions q ON q.id=a.question_id JOIN daily_plans p ON p.id=q.plan_id
    WHERE q.target_id=? ORDER BY a.id`).all(targetId);
  const byDate = {};
  for (const a of answers) (byDate[a.plan_date] ||= []).push(a.score);
  const trend = Object.entries(byDate).map(([date, s]) => ({ date, avg: Math.round(s.reduce((x, y) => x + y, 0) / s.length), count: s.length }));
  const byCat = {};
  for (const a of answers) (byCat[a.category] ||= []).push(a.score);
  const avg = answers.length ? Math.round(answers.reduce((x, a) => x + a.score, 0) / answers.length) : null;
  return {
    total_answers: answers.length, average: avg, trend,
    by_category: Object.fromEntries(Object.entries(byCat).map(([k, s]) => [k, Math.round(s.reduce((x, y) => x + y, 0) / s.length)])),
    weaknesses: ctx.db.prepare('SELECT * FROM weaknesses WHERE target_id=? ORDER BY resolved, count DESC, last_seen DESC').all(targetId),
    recent: answers.slice(-5).reverse(),
  };
}

export function answersFor(ctx, questionId) {
  const q = ctx.db.prepare('SELECT target_id FROM interview_questions WHERE id=?').get(questionId);
  if (!q) throw httpError(404, '질문을 찾을 수 없습니다.');
  requireTarget(ctx, q.target_id);
  return ctx.db.prepare('SELECT * FROM practice_answers WHERE question_id=? ORDER BY id DESC').all(questionId)
    .map((a) => ({ ...a, feedback: pj(a.feedback_json), feedback_json: undefined }));
}

export function setWeaknessResolved(ctx, id, resolved = true) {
  const w = ctx.db.prepare('SELECT target_id FROM weaknesses WHERE id=?').get(id);
  if (!w) throw httpError(404, '약점 항목을 찾을 수 없습니다.');
  requireTarget(ctx, w.target_id);
  ctx.db.prepare('UPDATE weaknesses SET resolved=? WHERE id=?').run(resolved ? 1 : 0, id);
  return ctx.db.prepare('SELECT * FROM weaknesses WHERE id=?').get(id);
}

/** FR-6.5 약점 보충 학습 (지식베이스 RAG) */
export async function supplement(ctx, targetId, topic) {
  const { job } = requireTarget(ctx, targetId);
  if (!topic) {
    const w = ctx.db.prepare('SELECT topic FROM weaknesses WHERE target_id=? AND resolved=0 ORDER BY count DESC, last_seen DESC LIMIT 1').get(targetId);
    if (!w) throw httpError(400, '보충할 약점이 없습니다. 면접 연습을 먼저 진행하세요.');
    topic = w.topic;
  }
  const hits = await ctx.store.search(topic, { types: ['knowledge'], k: 4 });
  const c = buildContext(hits, labeler(ctx));
  const { data, mode } = await ctx.llm.json({
    feature: 'supplement',
    system: SYSTEM_COACH,
    maxTokens: 3500,
    temperature: 0.4,
    prompt: `면접 약점 주제 "${topic}"에 대한 15분 분량 보충 학습 자료를 만드세요. ${job.company}(${job.tech_stack.join(', ')}) 면접 맥락에 맞추세요.
근거 블록을 우선 활용하고 사용한 출처 id를 used_sources에 넣으세요. 주제와 무관한 근거는 쓰지 마세요.
lesson은 마크다운 본문으로 "### 개념", "### 동작 원리", "### 예시", "### 면접 답변 포인트" 소제목을 순서대로 포함하세요. quiz는 2문항.

[근거]
${c.block || '(없음)'}

JSON: {"topic":"${topic}","lesson":"### 개념\\n...","key_points":["핵심 3~5개"],
"quiz":[{"q":"","choices":["","","",""],"answer_index":0,"explanation":""}],"used_sources":["S1"]}`,
    validate: (o) => typeof o?.lesson === 'string' && o.lesson.length > 80 && Array.isArray(o?.quiz),
    mock: () => mockSupplement(topic, hits, c.sources, job),
  });
  const used = new Set(data.used_sources || []);
  return { ...data, sources: used.size ? c.sources.filter((s) => used.has(s.id)) : c.sources, mode };
}

function mockSupplement(topic, hits, sources, job) {
  const body = hits.slice(0, 3).map((h, i) => `### 참고 ${i + 1} [${sources[i].id}]\n${h.text.replace(/^\[[^\]]*\]\n/, '')}`).join('\n\n');
  const points = hits.flatMap((h) => h.text.split('\n').filter((l) => /^[-*]\s/.test(l)).map((l) => l.replace(/^[-*]\s*/, ''))).slice(0, 4);
  return {
    topic,
    lesson: `## ${topic} 보충 학습\n\n**왜 중요한가?** ${job.company} 면접에서 ${topic}은(는) 실무 문제 해결력을 확인하는 단골 주제입니다.\n\n${body || '_관련 지식베이스 문서가 없습니다. 공식 문서를 참고하세요._'}\n\n### 면접 답변 포인트\n1. 한 문장 정의로 시작\n2. 동작 원리와 트레이드오프\n3. 본인 프로젝트 적용 경험과 수치 성과`,
    key_points: points.length ? points : [`${topic}의 정의`, '동작 원리', '장단점과 대안', '실무 적용 사례'],
    quiz: [
      { q: `${topic}을(를) 면접에서 설명할 때 가장 먼저 말해야 하는 것은?`, choices: ['한 문장 정의(결론)', '개인적인 감상', '관련 없는 경험', '모른다고 답하기'], answer_index: 0, explanation: '두괄식으로 정의를 먼저 말하고 원리·경험으로 뒷받침합니다.' },
      { q: '기술 답변의 설득력을 높이는 요소가 아닌 것은?', choices: ['트레이드오프 언급', '수치 성과', '실제 적용 경험', '용어 나열만 하기'], answer_index: 3, explanation: '용어 나열보다 원리와 경험의 연결이 중요합니다.' },
    ],
    used_sources: sources.slice(0, 3).map((s) => s.id),
  };
}
