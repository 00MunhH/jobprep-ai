/**
 * FR-1.6 URL로 공고 가져오기
 * 사용자가 준 공고 주소의 페이지를 한 번 읽어 본문을 뽑고, 기존 importJob(AI 구조화)에 원본 링크와 함께 넘긴다.
 *
 * 안전장치
 * - http/https만, 내부망·루프백·링크로컬 주소 차단(SSRF), 리다이렉트마다 재검사(최대 3회)
 * - 10초 제한, 2MB 제한, HTML/텍스트만
 * - robots.txt가 막은 경로는 읽지 않고 붙여넣기를 안내
 * - 본문은 AI 구조화(요약·요건 목록)만 저장하고 원문 HTML은 저장하지 않는다
 */
import dns from 'node:dns/promises';
import net from 'node:net';
import { httpError } from './documents.js';

const UA = 'JobPrepAI-local/0.1 (+job posting import, single user request)';
const MAX_BYTES = 2 * 1024 * 1024;
const TIMEOUT_MS = 10_000;

export function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith('::ffff:')) return isPrivateIp(v.slice(7));
  return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80');
}

/** 외부 공개 주소인지 확인 (호스트 이름은 DNS로 풀어 모든 주소를 검사) */
export async function assertPublicUrl(raw, lookup = dns.lookup) {
  let u;
  try { u = new URL(String(raw).trim()); } catch { throw httpError(400, '올바른 URL이 아닙니다.'); }
  if (!['http:', 'https:'].includes(u.protocol)) throw httpError(400, 'http/https 주소만 가져올 수 있습니다.');
  if (u.username || u.password) throw httpError(400, '계정 정보가 들어간 URL은 쓸 수 없습니다.');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (/^localhost$|\.localhost$|\.local$|\.internal$/i.test(host)) throw httpError(400, '내부 주소는 가져올 수 없습니다.');
  const addrs = net.isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => {
    throw httpError(400, `주소를 찾을 수 없습니다: ${host}`);
  });
  if (addrs.some((a) => isPrivateIp(a.address))) throw httpError(400, '내부망 주소는 가져올 수 없습니다.');
  return u;
}

/** robots.txt의 User-agent: * 규칙으로 경로 허용 여부 (가장 긴 일치 규칙 우선, 못 읽으면 허용) */
export function robotsAllows(robotsTxt, path) {
  let applies = false;
  const rules = [];
  for (const line of String(robotsTxt).split(/\r?\n/)) {
    const [k, ...rest] = line.replace(/#.*/, '').split(':');
    const key = k.trim().toLowerCase();
    const val = rest.join(':').trim();
    if (key === 'user-agent') applies = val === '*';
    else if (applies && (key === 'allow' || key === 'disallow') && val) rules.push({ allow: key === 'allow', val });
  }
  const toRe = (p) => new RegExp('^' + p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$'));
  const hit = rules.filter((r) => toRe(r.val).test(path)).sort((a, b) => b.val.length - a.val.length)[0];
  return !hit || hit.allow;
}

async function fetchLimited(url, { accept = 'text/html,text/plain;q=0.9,*/*;q=0.1', fetchImpl = fetch } = {}) {
  let current = url;
  for (let i = 0; i <= 3; i++) {
    const u = await assertPublicUrl(current);
    const res = await fetchImpl(u, {
      redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { 'User-Agent': UA, Accept: accept, 'Accept-Language': 'ko-KR,ko;q=0.9' },
    });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      current = new URL(res.headers.get('location'), u).href;
      continue;
    }
    const len = Number(res.headers.get('content-length') || 0);
    if (len > MAX_BYTES) throw httpError(400, '페이지가 너무 큽니다(2MB 초과).');
    const reader = res.body?.getReader();
    const chunks = [];
    let total = 0;
    while (reader) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > MAX_BYTES) { reader.cancel(); throw httpError(400, '페이지가 너무 큽니다(2MB 초과).'); }
      chunks.push(value);
    }
    const buf = Buffer.concat(chunks);
    const type = res.headers.get('content-type') || '';
    const charset = (type.match(/charset=([\w-]+)/i)?.[1] || buf.subarray(0, 2048).toString('latin1').match(/charset=["']?([\w-]+)/i)?.[1] || 'utf-8').toLowerCase();
    let body;
    try { body = new TextDecoder(charset === 'ks_c_5601-1987' ? 'euc-kr' : charset).decode(buf); } catch { body = buf.toString('utf8'); }
    return { status: res.status, type, body, finalUrl: u.href };
  }
  throw httpError(400, '리다이렉트가 너무 많습니다.');
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·', bull: '•', hellip: '…', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”' };
export const decodeEntities = (s) => String(s).replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) =>
  e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENT[e.toLowerCase()] ?? m);

/** HTML → 줄 단위 본문 텍스트 */
export function htmlToText(html) {
  return decodeEntities(String(html)
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|iframe|template|head|nav|footer|header|form|button|select)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<\/?(p|div|li|ul|ol|h[1-6]|tr|table|section|article|dt|dd|dl)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' '))
    .replace(/[ \t\u00a0]+/g, ' ')
    .split('\n').map((l) => l.trim()).filter(Boolean)
    .filter((l, i, a) => l !== a[i - 1])
    .join('\n');
}

/** schema.org JobPosting(JSON-LD)이 있으면 가장 정확한 본문으로 쓴다 */
export function extractJsonLdJob(html) {
  for (const m of String(html).matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    let data;
    try { data = JSON.parse(m[1].trim()); } catch { continue; }
    const items = [data, ...(Array.isArray(data) ? data : []), ...(data?.['@graph'] || [])].flat();
    const job = items.find((x) => x && [].concat(x['@type'] || []).includes('JobPosting'));
    if (!job) continue;
    const loc = [].concat(job.jobLocation || []).map((l) => {
      const a = l?.address || {};
      return [a.addressRegion, a.addressLocality, a.streetAddress].filter(Boolean).join(' ');
    }).filter(Boolean).join(' / ');
    return [
      job.hiringOrganization?.name ? `회사명: ${job.hiringOrganization.name}` : '',
      job.title ? `포지션: ${job.title}` : '',
      loc ? `근무지: ${loc}` : '',
      job.employmentType ? `고용형태: ${[].concat(job.employmentType).join(', ')}` : '',
      job.experienceRequirements ? `경력: ${typeof job.experienceRequirements === 'string' ? job.experienceRequirements : JSON.stringify(job.experienceRequirements)}` : '',
      job.validThrough ? `접수 마감: ${String(job.validThrough).slice(0, 10)}` : '',
      job.datePosted ? `게시일: ${String(job.datePosted).slice(0, 10)}` : '',
      '',
      htmlToText(decodeEntities(job.description || '')),
    ].filter((l, i) => l || i === 7).join('\n');
  }
  return null;
}

/** 페이지에서 공고 본문 텍스트를 뽑는다 */
export function extractPostingText(html) {
  const ld = extractJsonLdJob(html);
  if (ld && ld.length > 150) return { text: ld, method: 'json-ld' };
  const title = decodeEntities(String(html).match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').trim();
  const main = String(html).match(/<(main|article)\b[\s\S]*?<\/\1>/i)?.[0];
  const text = htmlToText(main && htmlToText(main).length > 300 ? main : html);
  return { text: (title ? `${title}\n` : '') + text, method: main ? 'main' : 'body' };
}

/** URL → 공고 원문 텍스트 (robots 확인 포함) */
export async function fetchPostingText(url, { fetchImpl = fetch } = {}) {
  const u = await assertPublicUrl(url);
  const robots = await fetchLimited(new URL('/robots.txt', u).href, { accept: 'text/plain', fetchImpl }).catch(() => null);
  if (robots && robots.status === 200 && !robotsAllows(robots.body, u.pathname + u.search)) {
    throw httpError(422, '이 사이트는 robots.txt로 자동 수집을 막고 있습니다. 공고 본문을 복사해 붙여넣고 URL만 함께 입력하세요.');
  }
  const page = await fetchLimited(u.href, { fetchImpl });
  if (page.status >= 400) throw httpError(422, `페이지를 열 수 없습니다 (HTTP ${page.status}). 마감·삭제된 공고일 수 있습니다.`);
  if (!/html|text\/plain/i.test(page.type)) throw httpError(422, `공고 페이지가 아닙니다 (${page.type || '형식 알 수 없음'}).`);
  const { text, method } = /text\/plain/i.test(page.type) ? { text: page.body, method: 'text' } : extractPostingText(page.body);
  if (text.replace(/\s/g, '').length < 150) {
    throw httpError(422, '페이지에서 공고 본문을 읽지 못했습니다 (로그인이 필요하거나 화면을 스크립트로 그리는 사이트). 본문을 복사해 붙여넣고 URL을 함께 입력하세요.');
  }
  return { text: text.slice(0, 12000), method, finalUrl: page.finalUrl };
}
