// deck.html → PDF + 슬라이드별 PNG(검수용). 헤드리스 Edge를 DevTools 프로토콜로 제어.
// 사용: node report/render.mjs  (build_report.js 실행 후)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const HTML = path.join(DIR, 'build', 'deck.html');
const PDF = path.join(DIR, 'JobPrep_AI_결과보고서.pdf');
const QA = path.join(DIR, 'build', 'qa');
const EDGE = process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9334;
const only = process.argv.slice(2).map(Number).filter(Boolean); // 특정 슬라이드만 PNG: node render.mjs 3 5
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

fs.mkdirSync(QA, { recursive: true });
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'jobprep-render-'));
const edge = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' });
try {
  let page;
  for (let i = 0; i < 40 && !page; i++) {
    try { page = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page'); } catch { await sleep(300); }
  }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  let seq = 0; const pending = new Map();
  ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
  const send = (method, params = {}) => new Promise((res, rej) => { const id = ++seq; pending.set(id, (m) => (m.error ? rej(new Error(m.error.message)) : res(m.result))); ws.send(JSON.stringify({ id, method, params })); });
  const evaluate = async (expr) => (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result.value;

  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: pathToFileURL(HTML).href });
  for (let i = 0; i < 50 && (await evaluate("document.readyState + ':' + [...document.images].every(i => i.complete)")) !== 'complete:true'; i++) await sleep(200);
  await evaluate('document.fonts.ready.then(() => 1)');

  // 검수용 PNG (화면 모드: 슬라이드 사이 여백 제거 후 각 슬라이드 클립)
  await evaluate("document.body.style.background='#fff'; document.querySelectorAll('.slide').forEach(s => { s.style.margin = '0'; s.style.boxShadow = 'none'; }); 1");
  const rects = await evaluate("[...document.querySelectorAll('.slide')].map(s => { const r = s.getBoundingClientRect(); return { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height }; })");
  for (const [i, r] of rects.entries()) {
    if (only.length && !only.includes(i + 1)) continue;
    const { data } = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: r.x, y: r.y, width: r.w, height: r.h, scale: 1 } });
    fs.writeFileSync(path.join(QA, `slide-${String(i + 1).padStart(2, '0')}.png`), Buffer.from(data, 'base64'));
  }
  // PDF
  if (!only.length) {
    const { data } = await send('Page.printToPDF', { printBackground: true, preferCSSPageSize: true, marginTop: 0, marginBottom: 0, marginLeft: 0, marginRight: 0, displayHeaderFooter: false });
    fs.writeFileSync(PDF, Buffer.from(data, 'base64'));
  }
  // 넘침 검사: 텍스트 상자 내용이 상자보다 큰 경우 보고
  const overflow = await evaluate(`[...document.querySelectorAll('.slide')].flatMap((s, si) => [...s.querySelectorAll('.t')].filter(t => t.scrollHeight > t.clientHeight + 2 || t.scrollWidth > t.clientWidth + 2).map(t => ({ slide: si + 1, text: t.innerText.slice(0, 50), over: t.scrollHeight - t.clientHeight })))`);
  console.log(`✔ 슬라이드 ${rects.length}장 PNG → ${path.relative(process.cwd(), QA)}${only.length ? '' : `, PDF → ${path.relative(process.cwd(), PDF)}`}`);
  if (overflow.length) console.log('⚠ 넘침 후보:', JSON.stringify(overflow, null, 1));
  ws.close();
} finally {
  edge.kill();
  await sleep(800);
  try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch { /* Edge가 늦게 종료되면 임시 프로필은 OS 정리에 맡김 */ }
}
