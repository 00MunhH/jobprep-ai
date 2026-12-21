import { pj, sj, jobToText } from '../db.js';
import { SYSTEM_COACH } from '../ai/llm.js';
import { matchSkills } from '../ai/skills.js';
import { getProfile, httpError } from './documents.js';
import { jobSkills } from './jobs.js';
import { requireTarget, latestPrep } from './prep.js';
import { searchMyDocs } from './scope.js';
import { CURRICULUM, TECH_QUESTIONS, BEHAVIOR_QUESTIONS, genericTechQuestion } from './banks.js';

export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** FR-5.1 날짜별 데일리 플랜 (없으면 생성) */
export async function getOrCreateDaily(ctx, targetId, date = today()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw httpError(400, 'date 형식은 YYYY-MM-DD 입니다.');
  const { job } = requireTarget(ctx, targetId);
  const existing = ctx.db.prepare('SELECT * FROM daily_plans WHERE target_id=? AND plan_date=?').get(targetId, date);
  if (existing) return hydratePlan(ctx, existing);

  const profile = getProfile(ctx);
  const prep = latestPrep(ctx, targetId);
  const { need, preferred } = jobSkills(job, profile.skills);
  const gap = matchSkills(profile.skills, need, preferred);
  const gapSkills = prep?.skill_gap?.filter((g) => g.status !== '보유').map((g) => g.skill) || gap.missing;
  const studyPool = [...new Set([...gapSkills, ...gap.matched])];
  const dayIndex = ctx.db.prepare('SELECT COUNT(*) c FROM daily_plans WHERE target_id=? AND plan_date < ?').get(targetId, date).c;
  const focus = studyPool.length ? studyPool[dayIndex % studyPool.length] : (need[0] || job.job_role);
  const roadmapWeek = prep?.roadmap?.[Math.min(Math.floor(dayIndex / 7), (prep.roadmap.length || 1) - 1)];
  const weaknesses = ctx.db.prepare('SELECT topic, count FROM weaknesses WHERE target_id=? AND resolved=0 ORDER BY count DESC, last_seen DESC LIMIT 2').all(targetId);
  const resumeHits = profile.hasDocuments
    ? await searchMyDocs(ctx, `${job.title} ${focus} 프로젝트 경험`, 3)
    : [];
  const asked = ctx.db.prepare('SELECT question FROM interview_questions WHERE target_id=? ORDER BY id DESC LIMIT 30').all(targetId).map((r) => r.question);

  const { data, mode } = await ctx.llm.json({
    feature: 'daily_plan',
    system: SYSTEM_COACH,
    maxTokens: 2000,
    temperature: 0.7,
    prompt: `${date} 하루치(총 2시간 내외) 취업 준비 플랜을 만드세요. (준비 ${dayIndex + 1}일차)
- tasks 3~4개: 오늘의 집중 기술 "${focus}" 학습 1~2개, 약점 보충(있으면) 1개, 서류/기업분석 1개. minutes 포함
- questions 정확히 5개: 기술(오늘 집중 기술) 2, 프로젝트(아래 이력서 근거 기반) 1, 인성 1, ${weaknesses.length ? '약점 재질문' : '기업 맞춤'} 1
- 이미 했던 질문은 피하세요.

[목표 공고]
${jobToText(job)}
[이번 주 로드맵] ${roadmapWeek ? `${roadmapWeek.theme}: ${roadmapWeek.tasks.join(', ')}` : '없음'}
[미해결 약점] ${weaknesses.map((w) => `${w.topic}(x${w.count})`).join(', ') || '없음'}
[이력서 근거]
${resumeHits.map((h) => h.text).join('\n---\n') || '(없음)'}
[최근 질문]
${asked.slice(0, 10).join('\n') || '(없음)'}

JSON: {"focus":"${focus}","tasks":[{"type":"학습|약점보충|서류|기업분석","title":"","detail":"","minutes":30}],
"questions":[{"category":"기술|프로젝트|인성|기업|약점","question":"","intent":"면접관이 확인하려는 점"}]}`,
    validate: (o) => Array.isArray(o?.tasks) && Array.isArray(o?.questions) && o.questions.length >= 3,
    mock: () => mockDaily({ job, focus, dayIndex, weaknesses, resumeHits, asked, roadmapWeek }),
  });

  const tasks = data.tasks.map((t, i) => ({ id: `t${i + 1}`, type: t.type || '학습', title: t.title, detail: t.detail || '', minutes: t.minutes || 30, done: false }));
  const r = ctx.db.prepare('INSERT INTO daily_plans(target_id, plan_date, tasks_json, mode) VALUES (?,?,?,?)')
    .run(targetId, date, sj({ focus: data.focus || focus, tasks }), mode);
  const planId = Number(r.lastInsertRowid);
  const ins = ctx.db.prepare('INSERT INTO interview_questions(plan_id, target_id, category, question, intent) VALUES (?,?,?,?,?)');
  for (const q of data.questions.slice(0, 5)) ins.run(planId, targetId, q.category || '기술', q.question, q.intent || '');
  return hydratePlan(ctx, ctx.db.prepare('SELECT * FROM daily_plans WHERE id=?').get(planId));
}

function hydratePlan(ctx, p) {
  const body = pj(p.tasks_json, { tasks: [] });
  const questions = ctx.db.prepare(`SELECT q.*, (SELECT MAX(score) FROM practice_answers a WHERE a.question_id=q.id) best_score,
      (SELECT COUNT(*) FROM practice_answers a WHERE a.question_id=q.id) attempts
    FROM interview_questions q WHERE plan_id=? ORDER BY id`).all(p.id);
  return { id: p.id, target_id: p.target_id, plan_date: p.plan_date, mode: p.mode, focus: body.focus, tasks: body.tasks, questions,
    streak: streak(ctx, p.target_id) };
}

/** FR-5.4 과제 완료 토글 */
export function toggleTask(ctx, planId, taskId, done) {
  const p = ctx.db.prepare('SELECT * FROM daily_plans WHERE id=?').get(planId);
  if (!p) throw httpError(404, '플랜을 찾을 수 없습니다.');
  requireTarget(ctx, p.target_id); // 다른 사용자의 플랜이면 404
  const body = pj(p.tasks_json);
  const t = body.tasks.find((x) => x.id === taskId);
  if (!t) throw httpError(404, '과제를 찾을 수 없습니다.');
  t.done = done ?? !t.done;
  ctx.db.prepare('UPDATE daily_plans SET tasks_json=? WHERE id=?').run(sj(body), planId);
  return hydratePlan(ctx, ctx.db.prepare('SELECT * FROM daily_plans WHERE id=?').get(planId));
}

/** 연속 학습일: 과제 1개 이상 완료 또는 답변 1개 이상 제출한 날이 오늘(또는 어제)부터 이어지는 일수 */
export function streak(ctx, targetId) {
  const plans = ctx.db.prepare('SELECT id, plan_date, tasks_json FROM daily_plans WHERE target_id=? ORDER BY plan_date DESC').all(targetId);
  const active = new Set(plans.filter((p) => {
    const done = (pj(p.tasks_json, { tasks: [] }).tasks || []).some((t) => t.done);
    const ans = ctx.db.prepare('SELECT 1 FROM practice_answers a JOIN interview_questions q ON q.id=a.question_id WHERE q.plan_id=? LIMIT 1').get(p.id);
    return done || ans;
  }).map((p) => p.plan_date));
  let n = 0;
  const d = new Date();
  if (!active.has(fmt(d))) d.setDate(d.getDate() - 1);
  while (active.has(fmt(d))) { n++; d.setDate(d.getDate() - 1); }
  return n;
}
const fmt = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function listPlans(ctx, targetId) {
  requireTarget(ctx, targetId);
  return ctx.db.prepare('SELECT * FROM daily_plans WHERE target_id=? ORDER BY plan_date DESC').all(targetId).map((p) => hydratePlan(ctx, p));
}

// ---------- Mock ----------
function mockDaily({ job, focus, dayIndex, weaknesses, resumeHits, asked, roadmapWeek }) {
  const topics = CURRICULUM[focus] || [`${focus} 핵심 개념`, `${focus} 실습`, `${focus} 사례 분석`];
  const topic = topics[dayIndex % topics.length];
  const tasks = [
    { type: '학습', title: `${focus}: ${topic}`, detail: `개념 정리 노트(1페이지) 작성 후, 예제 코드로 직접 확인하세요.${roadmapWeek ? ` (로드맵: ${roadmapWeek.theme})` : ''}`, minutes: 45 },
    { type: '학습', title: `${focus} 면접 예상답변 2개 작성`, detail: '오늘 질문 중 기술 질문 2개에 STAR/원리 중심으로 답변해 보세요.', minutes: 25 },
  ];
  if (weaknesses.length) tasks.push({ type: '약점보충', title: `약점 보충: ${weaknesses[0].topic}`, detail: '면접 연습 화면에서 "보충 학습 생성"으로 미니 강의와 퀴즈를 풀어보세요.', minutes: 25 });
  tasks.push(dayIndex % 2 === 0
    ? { type: '서류', title: '이력서 수정안 1개 반영', detail: '준비 패키지의 이력서 수정안 중 하나를 실제 이력서에 반영하세요.', minutes: 20 }
    : { type: '기업분석', title: `${job.company} 기업 분석`, detail: '서비스, 최근 뉴스, 기술블로그 글 1편을 읽고 지원동기에 연결할 포인트를 메모하세요.', minutes: 20 });

  const pick = (arr, off = 0) => {
    const fresh = arr.filter((q) => !asked.includes(q));
    const pool = fresh.length ? fresh : arr;
    return pool[(dayIndex + off) % pool.length];
  };
  const techPool = TECH_QUESTIONS[focus] || [genericTechQuestion(focus), `${focus}을(를) 실무에 도입할 때 고려해야 할 점은 무엇인가요?`];
  const questions = [
    { category: '기술', question: pick(techPool, 0), intent: `${focus} 원리 이해도` },
    { category: '기술', question: pick(techPool.length > 1 ? techPool : [...techPool, `${focus} 사용 시 겪었던 문제와 해결 방법은?`], 1), intent: `${focus} 응용력` },
  ];
  const projHit = resumeHits.find((h) => /^\[[^\]]*프로젝트 > /.test(h.text)) || resumeHits.find((h) => /트러블슈팅 > /.test(h.text)) || resumeHits[0];
  const projLine = projHit?.text.match(/^\[([^\]]*)\]/)?.[1]?.split(' > ').pop();
  questions.push({ category: '프로젝트', question: projLine ? `이력서의 "${projLine}"에서 본인이 맡은 역할과 가장 어려웠던 기술적 문제는 무엇이었나요?` : '가장 자신 있는 프로젝트에서 본인의 역할과 기술적 의사결정을 설명해 주세요.', intent: '실제 기여도와 문제 해결력' });
  questions.push({ category: '인성', question: pick(BEHAVIOR_QUESTIONS, 2), intent: '협업·태도' });
  questions.push(weaknesses.length
    ? { category: '약점', question: `지난번 부족했던 "${weaknesses[0].topic}"에 대해 다시 설명해 주세요.`, intent: '약점 보완 여부 확인' }
    : { category: '기업', question: `${job.company}에 지원한 이유와 입사 후 ${job.job_role}로서 기여하고 싶은 점은 무엇인가요?`, intent: '지원 동기·회사 이해도' });
  return { focus, tasks, questions };
}
