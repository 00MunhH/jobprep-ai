/**
 * 마크다운/텍스트 청크 분할.
 * 1) 헤딩(#, ##, ###) 단위 섹션  2) maxLen 초과 시 문단→문장 단위로 분할  3) overlap 만큼 앞 청크 꼬리 포함
 * 각 청크 앞에 소속 헤딩 경로를 붙여 검색 문맥을 보존한다.
 */
export function chunkText(text, { maxLen = 600, overlap = 80 } = {}) {
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  const sections = [];
  const headings = [];
  let buf = [];
  const flush = () => {
    const body = buf.join('\n').trim();
    if (body) sections.push({ path: headings.filter(Boolean).join(' > '), body });
    buf = [];
  };
  for (const line of lines) {
    const m = line.match(/^(#{1,3})\s+(.*)$/);
    if (m) {
      flush();
      const level = m[1].length;
      headings.length = level - 1;
      headings[level - 1] = m[2].trim();
    } else buf.push(line);
  }
  flush();

  const chunks = [];
  for (const s of sections) {
    const prefix = s.path ? `[${s.path}]\n` : '';
    for (const piece of splitLong(s.body, maxLen)) chunks.push(prefix + piece);
  }
  if (overlap > 0) {
    for (let i = chunks.length - 1; i > 0; i--) {
      const prevBody = chunks[i - 1].replace(/^\[[^\]]*\]\n/, '');
      if (prevBody.length > maxLen / 2) {
        // 같은 섹션이 길어서 쪼개진 경우에만 오버랩 부여
        const tail = prevBody.slice(-overlap);
        const headerMatch = chunks[i].match(/^\[[^\]]*\]\n/);
        const header = headerMatch ? headerMatch[0] : '';
        if (header && chunks[i - 1].startsWith(header)) {
          chunks[i] = header + '…' + tail + '\n' + chunks[i].slice(header.length);
        }
      }
    }
  }
  return chunks;
}

function splitLong(body, maxLen) {
  if (body.length <= maxLen) return [body];
  const out = [];
  let cur = '';
  const units = body.split(/\n\s*\n/).flatMap((p) => (p.length > maxLen ? p.split(/(?<=[.!?。]|다\.)\s+|\n/) : [p]));
  for (const u of units) {
    if (!u.trim()) continue;
    if ((cur + '\n' + u).length > maxLen && cur) {
      out.push(cur.trim());
      cur = u;
    } else cur = cur ? cur + '\n' + u : u;
  }
  if (cur.trim()) out.push(cur.trim());
  // 그래도 긴 조각은 강제 분할
  return out.flatMap((c) => {
    if (c.length <= maxLen) return [c];
    const parts = [];
    for (let i = 0; i < c.length; i += maxLen) parts.push(c.slice(i, i + maxLen));
    return parts;
  });
}
