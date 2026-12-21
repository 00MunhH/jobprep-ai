/** LLM 응답에서 JSON 추출 (코드펜스·앞뒤 설명 제거) */
export function extractJson(text) {
  if (typeof text !== 'string') throw new Error('응답이 문자열이 아닙니다');
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fence ? fence[1] : text;
  const starts = [body.indexOf('{'), body.indexOf('[')].filter((i) => i >= 0);
  if (!starts.length) throw new Error('JSON을 찾을 수 없습니다');
  const start = Math.min(...starts);
  const open = body[start];
  const close = open === '{' ? '}' : ']';
  // 괄호 균형으로 끝 위치 찾기 (문자열 내부 무시)
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < body.length; i++) {
    const ch = body[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === open) depth++;
    else if (ch === close && --depth === 0) return JSON.parse(body.slice(start, i + 1));
  }
  throw new Error('JSON이 닫히지 않았습니다');
}
