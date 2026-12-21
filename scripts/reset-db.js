import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../src/config.js';

const db = process.env.DB_PATH || path.join(ROOT, 'data', 'app.db');
for (const f of [db, `${db}-wal`, `${db}-shm`]) if (fs.existsSync(f)) fs.rmSync(f);
console.log(`DB 초기화 완료: ${db} (다음 실행 시 시드 데이터로 재생성)`);
