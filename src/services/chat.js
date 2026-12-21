import { pj, sj } from '../db.js';
import { SYSTEM_COACH } from '../ai/llm.js';
import { buildContext, dedupeHits } from '../rag/store.js';
import { getProfile, httpError } from './documents.js';
import { labeler } from './prep.js';
import { uid, searchMyDocs } from './scope.js';

/** FR-7 AI 코치 챗: 내 서류 + 목표 공고 + 지식베이스 RAG */
export async function chat(ctx, message) {
  if (!message?.trim()) throw httpError(400, '메시지를 입력하세요.');
  const targetJobIds = ctx.db.prepare('SELECT job_id FROM targets WHERE user_id=?').all(uid(ctx)).map((r) => r.job_id);
  const hits = dedupeHits([
    ...await searchMyDocs(ctx, message, 3),
    ...(targetJobIds.length ? await ctx.store.search(message, { types: ['job'], ownerIds: targetJobIds, k: 2 }) : []),
    ...await ctx.store.search(message, { types: ['knowledge'], k: 3 }),
  ]).slice(0, 8); // 유형별 상위 k를 모두 유지 (내 서류 근거가 지식 문서에 밀리지 않도록)
  const c = buildContext(hits, labeler(ctx));
  const profile = getProfile(ctx);
  const history = ctx.db.prepare('SELECT role, content FROM chat_messages WHERE user_id=? ORDER BY id DESC LIMIT 6').all(uid(ctx)).reverse();

  const { data, mode } = await ctx.llm.json({
    feature: 'chat',
    system: SYSTEM_COACH,
    maxTokens: 1200,
    temperature: 0.3,
    prompt: `구직자의 질문에 근거 블록을 활용해 답하세요. 근거를 사용한 문장 끝에 [S1]처럼 표시하세요.
지원자가 실제로 한 일(사용 기술·해결 방법·수치)은 이력서/포트폴리오 근거에 적힌 그대로만 쓰고, 근거에 없는 조치(예: 쓰지 않은 설정 변경)를 했다고 지어내지 마세요.
개념 설명이 필요하면 "이론" 부분과 "내 경험" 부분을 구분하세요. "내 경험"에는 근거 문장을 인용하고, 그 경험을 이론과 어떻게 연결해 말하면 좋을지(예: "격리수준만으로는 부족해 락을 선택했다") 답변 전략을 제시하세요.
[프로필] ${profile.career_level}, 보유기술: ${profile.skills.join(', ') || '없음'}
[최근 대화]
${history.map((h) => `${h.role === 'user' ? '사용자' : '코치'}: ${h.content.slice(0, 300)}`).join('\n') || '(없음)'}
[근거]
${c.block || '(없음)'}
[질문] ${message}

JSON: {"answer":"마크다운 답변","used_sources":["S1"]}`,
    validate: (o) => typeof o?.answer === 'string',
    mock: () => ({
      answer: hits.length
        ? `질문과 관련된 내용을 찾았습니다.\n\n${hits.slice(0, 3).map((h, i) => `- ${h.text.replace(/^\[[^\]]*\]\n/, '').split('\n').map((l) => l.replace(/^[-*]\s*/, '').trim()).filter(Boolean).slice(0, 2).join(' / ').slice(0, 160)} [${c.sources[i].id}]`).join('\n')}\n\n> (Mock 모드) Bedrock을 연결하면 위 근거를 바탕으로 맞춤 답변을 생성합니다.`
        : '관련 근거를 찾지 못했습니다. 이력서를 등록하거나 질문을 구체적으로 해주세요.',
      used_sources: c.sources.slice(0, 3).map((s) => s.id),
    }),
  });
  const used = new Set(data.used_sources || []);
  const sources = c.sources.filter((s) => used.has(s.id));
  ctx.db.prepare('INSERT INTO chat_messages(user_id, role, content) VALUES (?, ?, ?)').run(uid(ctx), 'user', message);
  ctx.db.prepare('INSERT INTO chat_messages(user_id, role, content, sources_json) VALUES (?, ?, ?, ?)').run(uid(ctx), 'assistant', data.answer, sj(sources));
  return { answer: data.answer, sources, mode };
}

export function chatHistory(ctx) {
  return ctx.db.prepare('SELECT * FROM chat_messages WHERE user_id=? ORDER BY id').all(uid(ctx))
    .map((m) => ({ ...m, sources: pj(m.sources_json, []), sources_json: undefined }));
}
