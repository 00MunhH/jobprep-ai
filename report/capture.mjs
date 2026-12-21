// 보고서용 UI 화면 캡처: 데모 DB로 앱을 띄우고 헤드리스 Edge를 DevTools 프로토콜로 조작해 PNG 저장
// 사용: node report/capture.mjs   (사전: DEMO_DB=report/data/report.db 로 npm run demo 실행)
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'report', 'screens');
const EDGE = process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const APP_PORT = 3100, CDP_PORT = 9333;
const BASE = `http://127.0.0.1:${APP_PORT}`;
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitHttp(url, tries = 60) {
  for (let i = 0; i < tries; i++) {
    try { const r = await fetch(url); if (r.ok) return r; } catch { /* 대기 */ }
    await sleep(500);
  }
  throw new Error(`응답 없음: ${url}`);
}

// 1) 앱 서버 (데모 DB, Bedrock 모드)
const app = spawn(process.execPath, ['--env-file-if-exists=.env', 'src/server.js'], {
  cwd: ROOT, env: { ...process.env, PORT: String(APP_PORT), DB_PATH: path.join(ROOT, 'report', 'data', 'report.db'), AI_MODE: process.env.CAPTURE_AI_MODE || 'bedrock' },
  stdio: ['ignore', 'inherit', 'inherit'],
});
// 2) 헤드리스 Edge
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'jobprep-edge-'));
const edge = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profile}`, '--hide-scrollbars', '--lang=ko-KR', 'about:blank'], { stdio: 'ignore' });
const cleanup = () => { try { app.kill(); } catch {} try { edge.kill(); } catch {} };
process.on('exit', cleanup);

try {
  await waitHttp(`${BASE}/api/status`);
  await waitHttp(`http://127.0.0.1:${CDP_PORT}/json/version`);
  const page = (await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json()).find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  let seq = 0;
  const pending = new Map();
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  });
  const send = (method, params = {}) => new Promise((res, rej) => {
    const id = ++seq;
    pending.set(id, (m) => (m.error ? rej(new Error(`${method}: ${m.error.message}`)) : res(m.result)));
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expr) => (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result.value;
  const waitFor = async (cond, timeout = 120000) => {
    const t = Date.now();
    while (Date.now() - t < timeout) { if (await evaluate(`!!(${cond})`)) return; await sleep(300); }
    const snap = await evaluate('location.href + " | " + document.body.innerText.slice(0, 200) + " | view=" + (document.querySelector("#view")?.innerHTML || "").slice(0, 300) + " | badge=" + document.querySelector("#ai-badge")?.textContent').catch((e) => e.message);
    throw new Error(`대기 시간 초과: ${cond}\n현재 화면: ${snap}`);
  };
  const setSize = (w, h) => send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1.5, mobile: false });
  const go = async (hash, readyCond) => {
    await send('Page.navigate', { url: `${BASE}/#${hash}` });
    await sleep(400);
    await evaluate('location.reload(), 1');
    await waitFor("document.readyState === 'complete'");
    await waitFor(readyCond);
    await sleep(500);
  };
  const shot = async (name, { full = false } = {}) => {
    let clip;
    if (full) {
      const h = await evaluate('Math.min(Math.max(document.documentElement.scrollHeight, document.querySelector("main").scrollHeight), 2400)');
      clip = { x: 0, y: 0, width: 1440, height: h, scale: 1 };
    }
    const { data } = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: !!full, ...(clip ? { clip } : {}) });
    fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(data, 'base64'));
    console.log('📸', name);
  };
  const click = (sel) => evaluate(`document.querySelector(${JSON.stringify(sel)}).click(), 1`);

  await send('Page.enable');
  await send('Runtime.enable');
  await setSize(1440, 900);
  await go('dashboard', "document.querySelector('#ai-badge').textContent.includes('Bedrock') && document.body.innerText.includes('목표 공고')");
  await shot('01_dashboard');

  await go('documents', "document.querySelector('.card table')");
  await evaluate("document.querySelector('#doc-list').scrollIntoView(), 1");
  await shot('02_documents');

  await go('jobs', "document.querySelectorAll('.job-item').length > 5");
  await evaluate("document.querySelector('#f-q').value='쿠버네티스와 카프카를 쓰는 서버 개발'; document.querySelector('#f-go').click(), 1");
  await waitFor("document.querySelector('.job-item .small.muted') && document.body.innerText.includes('유사도')");
  await sleep(600);
  await shot('03_jobs_semantic');

  // 공고 상세 + AI 요약·적합도 (클라우드웨이브 = 1번 공고)
  await evaluate("document.querySelector('[data-detail=\"1\"]').click(), 1");
  await waitFor("document.querySelector('#sum-box') && document.querySelector('#sum-box').innerText.includes('3줄 요약') && document.querySelector('#fit-box').innerText.includes('적합도')");
  await sleep(500);
  await shot('04_job_detail_summary');

  await go('recommend', "document.querySelectorAll('[data-pick]').length > 0");
  await evaluate("document.querySelector('#rec-list').scrollIntoView(), 1");
  await shot('05_recommend');

  for (const [tab, name] of [['docs', '06_prep_docs'], ['gap', '07_prep_gap'], ['resume', '08_prep_resume'], ['cover', '09_prep_cover'], ['src', '10_prep_sources']]) {
    await go(`prep?tab=${tab}`, `document.querySelector('[data-tab="${tab}"].active')`);
    await evaluate("document.querySelector('#prep-body').scrollIntoView(), 1");
    await shot(name);
  }

  await go('daily', "document.querySelectorAll('[data-q]').length === 5");
  await shot('11_daily');

  await go('practice', "document.querySelector('.score-circle') && document.querySelector('#report').innerText.includes('평균')");
  await evaluate("document.querySelector('#fb').scrollIntoView(), 1");
  await shot('12_practice_feedback');

  // 보충 학습 생성 (Bedrock 호출)
  await evaluate("document.querySelector('#supp').scrollIntoView(), 1");
  await click('#supp-go');
  await waitFor("document.querySelector('#supp-body').innerText.includes('퀴즈')");
  await evaluate("document.querySelectorAll('.quiz-opt')[0].click(), 1");
  await sleep(400);
  await evaluate("document.querySelector('#supp').scrollIntoView(), 1");
  await shot('13_supplement');

  await go('chat', "document.querySelectorAll('.msg').length >= 2");
  await shot('14_chat');

  // 공고 원문 가져오기 (Bedrock 구조화) — 공고가 하나 더 생기므로 마지막에 실행
  await go('jobs', "document.querySelectorAll('.job-item').length > 5");
  await click('#import-btn');
  await click('#imp-sample');
  await waitFor("document.querySelector('#imp-text').value.length > 50");
  await click('#imp-go');
  await waitFor("document.querySelector('#imp-result').innerText.includes('자격요건')");
  await sleep(400);
  await evaluate("document.querySelector('#imp-result').scrollIntoView({block:'end'}), 1");
  await shot('15_job_import');

  ws.close();
  console.log(`✔ 캡처 완료 → ${OUT}`);
} finally {
  cleanup();
  await sleep(500);
  fs.rmSync(profile, { recursive: true, force: true });
}
