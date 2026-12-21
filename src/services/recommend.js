import { randomUUID } from 'node:crypto';
import { listJobs, getJob, pj, sj } from '../db.js';
import { SYSTEM_COACH } from '../ai/llm.js';
import { matchSkills } from '../ai/skills.js';
import { cosine, mockEmbed } from '../rag/embed.js';
import { getProfile, getPreferences } from './documents.js';
import { uid } from './scope.js';
import { careerMatches, locationMatches, roleMatches, jobSkills, profileVector, normalizeSemantic, slimJob } from './jobs.js';

export const W_SKILL = 0.55;
export const W_SEMANTIC = 0.45;

/** FR-3.2~3.4 추천: 하드필터 → 스킬점수 + 의미점수 → Top N LLM 사유 */
export async function recommend(ctx, { limit = 10, reasonTop = 5 } = {}) {
  const pref = getPreferences(ctx);
  const profile = getProfile(ctx);
  const all = listJobs(ctx.db);
  const filtered = all.filter((j) =>
    roleMatches(j.job_role, pref.job_roles) &&
    careerMatches(j.career_level, pref.career_level) &&
    locationMatches(j.location, pref.locations));

  // 프로필 벡터: 서류가 있으면 서류 청크 평균, 없으면 관심기술/직군 텍스트
  let pv = profile.hasDocuments ? await profileVector(ctx, profile) : null;
  let useStore = !!pv;
  if (!pv) {
    const text = `${pref.job_roles.join(' ')} ${pref.career_level} ${pref.interests.join(' ')}`;
    pv = (await ctx.embedder.embed(text)).vector;
  }
  const have = [...profile.skills, ...pref.interests];
  const scored = [];
  for (const j of filtered) {
    const { need, preferred } = jobSkills(j, have);
    const m = matchSkills(have, need, preferred);
    let jv = useStore ? await ctx.store.ownerVector('job', j.id) : null;
    if (!jv || jv.length !== pv.length) jv = (await ctx.embedder.embed(`${j.title} ${j.description} ${j.tech_stack.join(' ')}`)).vector;
    const sem = jv.length === pv.length ? Math.max(0, cosine(pv, jv)) : Math.max(0, cosine(mockEmbed(have.join(' ')), mockEmbed(j.tech_stack.join(' '))));
    const score = W_SKILL * m.score + W_SEMANTIC * normalizeSemantic(sem, ctx.embedder.model);
    scored.push({ job: j, score, skill_score: m.score, semantic_score: sem, matched: m.matched, missing: m.missing, preferred_matched: m.prefMatched });
  }
  scored.sort((a, b) => b.score - a.score);
  const top = scored.slice(0, limit);

  // LLM 추천 사유 (Top N 일괄 1회 호출)
  const forReason = top.slice(0, reasonTop);
  let reasons = {};
  let mode = 'none';
  if (forReason.length) {
    const res = await ctx.llm.json({
      feature: 'recommend_reason',
      system: SYSTEM_COACH,
      maxTokens: 1500,
      prompt: `구직자 프로필과 추천 공고 목록입니다. 각 공고마다 "맞는 점"과 "보완할 점"을 담아 2문장 이내 추천 사유를 쓰세요.
JSON: {"reasons":[{"job_id":1,"reason":"..."}]}

[프로필] 전형: ${profile.career_level}, 경력 ${profile.years}년, 보유기술: ${profile.skills.join(', ') || '(서류 미등록)'}
관심기술: ${pref.interests.join(', ') || '-'}, 요약: ${profile.summary || '-'}
주요 프로젝트: ${profile.projects.slice(0, 3).map((p) => `${p.name}(${(p.tech || []).join('/')})`).join('; ') || '-'}

[공고]
${forReason.map((r) => `- job_id=${r.job.id} | ${r.job.company} ${r.job.title} | 매칭: ${r.matched.join(', ') || '없음'} | 부족: ${r.missing.join(', ') || '없음'} | 업무: ${r.job.description.slice(0, 120)}`).join('\n')}`,
      validate: (o) => Array.isArray(o?.reasons),
      mock: () => ({ reasons: forReason.map((r) => ({ job_id: r.job.id, reason: mockReason(r) })) }),
    });
    mode = res.mode;
    for (const x of res.data.reasons) reasons[x.job_id] = x.reason;
  }

  const batch = randomUUID().slice(0, 8);
  const ins = ctx.db.prepare(`INSERT INTO recommendations(user_id, resume_id, job_id, score, skill_score, semantic_score, matched, missing, reason, batch_id)
    VALUES (?,?,?,?,?,?,?,?,?,?)`);
  const items = top.map((r, i) => {
    const reason = reasons[r.job.id] || null;
    ins.run(uid(ctx), profile.resumeId, r.job.id, r.score, r.skill_score, r.semantic_score, sj(r.matched), sj(r.missing), reason, batch);
    return {
      rank: i + 1, job: slimJob(r.job), score: +r.score.toFixed(3), skill_score: +r.skill_score.toFixed(3),
      semantic_score: +r.semantic_score.toFixed(3), matched: r.matched, missing: r.missing,
      preferred_matched: r.preferred_matched, reason,
    };
  });
  return {
    batch_id: batch, mode, resume_id: profile.resumeId, preferences: pref, profile_skills: profile.skills,
    total_jobs: all.length, filtered: filtered.length, items,
    notice: profile.hasDocuments ? null : '등록된 서류가 없어 관심기술 기준으로 추천했습니다. 이력서를 등록하면 정확도가 높아집니다.',
  };
}

function mockReason(r) {
  const good = r.matched.length ? `보유하신 ${r.matched.slice(0, 3).join(', ')} 역량이 핵심 요건과 일치합니다` : '직군·전형 조건이 희망과 일치합니다';
  const gap = r.missing.length ? `${r.missing.slice(0, 2).join(', ')} 학습을 보완하면 경쟁력이 높아집니다.` : '요구 기술을 대부분 갖추고 있어 지원을 적극 추천합니다.';
  return `${good}. ${gap}`;
}

/** 가장 최근 추천 회차 (추천 화면 재방문 시 표시) — recommend()와 같은 응답 형태 */
export function latestRecommendations(ctx) {
  const b = ctx.db.prepare('SELECT batch_id, resume_id, created_at FROM recommendations WHERE user_id=? ORDER BY id DESC LIMIT 1').get(uid(ctx));
  if (!b) return null;
  const rows = ctx.db.prepare('SELECT * FROM recommendations WHERE batch_id=? ORDER BY score DESC').all(b.batch_id);
  const mode = ctx.db.prepare("SELECT mode FROM ai_logs WHERE feature='recommend_reason' AND error IS NULL ORDER BY id DESC LIMIT 1").get()?.mode || null;
  return {
    batch_id: b.batch_id, resume_id: b.resume_id, created_at: b.created_at, mode, previous: true,
    total_jobs: ctx.db.prepare('SELECT COUNT(*) c FROM job_postings').get().c, filtered: rows.length,
    items: rows.map((r, i) => ({
      rank: i + 1, job: slimJob(getJob(ctx.db, r.job_id)), score: r.score, skill_score: r.skill_score,
      semantic_score: +(+r.semantic_score).toFixed(3), matched: pj(r.matched, []), missing: pj(r.missing, []),
      preferred_matched: [], reason: r.reason,
    })),
  };
}
