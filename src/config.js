import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function loadConfig(overrides = {}) {
  const env = process.env;
  return {
    port: Number(env.PORT || 3000),
    dbPath: env.DB_PATH || path.join(ROOT, 'data', 'app.db'),
    aiMode: (env.AI_MODE || 'auto').toLowerCase(), // bedrock | mock | auto
    region: env.AWS_REGION || env.AWS_DEFAULT_REGION || 'ap-northeast-2',
    modelId: env.BEDROCK_MODEL_ID || 'global.anthropic.claude-sonnet-5-5',
    embedModelId: env.BEDROCK_EMBED_MODEL_ID || 'amazon.titan-embed-text-v2:0',
    embedDim: Number(env.BEDROCK_EMBED_DIM || 512),
    ...overrides,
  };
}
