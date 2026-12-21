import path from 'node:path';
import express from 'express';
import { loadConfig, ROOT } from './config.js';
import { openDb, seedIfEmpty } from './db.js';
import { LLM } from './ai/llm.js';
import { Embedder } from './rag/embed.js';
import { VectorStore } from './rag/store.js';
import { buildRouter } from './routes.js';

/** 앱 컨텍스트 생성 (테스트에서 재사용) */
export function createContext(overrides = {}) {
  const cfg = loadConfig(overrides);
  const db = openDb(cfg.dbPath);
  seedIfEmpty(db);
  const llm = new LLM(cfg, db);
  const embedder = new Embedder(llm);
  const store = new VectorStore(db, embedder);
  return { cfg, db, llm, embedder, store };
}

export function createApp(ctx) {
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use('/api', buildRouter(ctx));
  app.use(express.static(path.join(ROOT, 'public')));
  // 예시 서류 불러오기용 (UI의 "예시 이력서" 버튼)
  app.use('/examples', express.static(path.join(ROOT, 'examples'), { index: false }));
  return app;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(ROOT, 'src', 'server.js');
if (isMain) {
  const ctx = createContext();
  const app = createApp(ctx);
  app.listen(ctx.cfg.port, async () => {
    console.log(`JobPrep AI → http://localhost:${ctx.cfg.port}`);
    console.log(`AI 모드: ${ctx.cfg.aiMode} | 모델: ${ctx.cfg.modelId} | 리전: ${ctx.cfg.region}`);
    try {
      const n = await ctx.store.ensureIndex();
      console.log(`RAG 인덱스 준비 완료 (${ctx.embedder.model}, 신규 ${n}건) | 실효 AI 모드: ${ctx.llm.mode}`);
    } catch (e) {
      console.error('인덱싱 실패:', e.message);
    }
  });
}
