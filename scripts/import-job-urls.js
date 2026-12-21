// 실제 공고 URL 목록을 한 번에 가져온다 (URL 가져오기 기능 사용, 같은 URL은 건너뜀).
// 사용: node --env-file=.env scripts/import-job-urls.js [data/real_job_urls.json] [--db data/app.db]
import fs from 'node:fs';
import { createContext } from '../src/server.js';
import { importJob } from '../src/services/jobs.js';

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--') && args[args.indexOf(a) - 1] !== '--db') || 'data/real_job_urls.json';
const dbPath = args.includes('--db') ? args[args.indexOf('--db') + 1] : (process.env.DB_PATH || 'data/app.db');
const list = JSON.parse(fs.readFileSync(file, 'utf8')).postings;
const ctx = createContext({ dbPath, aiMode: process.env.AI_MODE });

let ok = 0;
for (const p of list) {
  const t0 = Date.now();
  try {
    const j = await importJob(ctx, { url: p.url });
    ok++;
    console.log(`${j.duplicate ? '= 이미 있음' : '+ 저장'} #${j.id} ${j.company} · ${j.title} | ${j.job_role}/${j.career_level} | ${j.location} | 마감 ${j.deadline || '-'} | ${(j.tech_stack || []).slice(0, 8).join(', ')} | ${j.mode || ''} ${j.fetch_method || ''} ${Date.now() - t0}ms`);
  } catch (e) {
    console.log(`! 실패 ${p.company} ${p.url} — ${e.message}`);
  }
  await new Promise((r) => setTimeout(r, 1500)); // 사이트 부하를 줄이려 요청 간격을 둔다
}
console.log(`완료 ${ok}/${list.length}`);
