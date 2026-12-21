import { extractSkills } from '../ai/skills.js';

export const MOCK_EMBED_MODEL = 'mock-hash-384';
const DIM = 384;

function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Mock 임베딩: 한국어 친화적 문자 bigram + 단어 unigram + 정규화 스킬 토큰을 해싱.
 * 결정론적이며, 같은 기술/단어를 공유하는 텍스트끼리 코사인 유사도가 높아진다.
 */
export function mockEmbed(text) {
  const v = new Float64Array(DIM);
  const t = String(text).toLowerCase();
  const add = (tok, w) => {
    const h = hash(tok);
    v[h % DIM] += (h & 1 ? 1 : -1) * w;
  };
  const words = t.split(/[^\p{L}\p{N}+#.]+/u).filter((w) => w.length > 1);
  for (const w of words) add('w:' + w, 1);
  const compact = t.replace(/\s+/g, '');
  for (let i = 0; i < compact.length - 1; i++) add('b:' + compact.slice(i, i + 2), 0.5);
  for (const s of extractSkills(text)) add('s:' + s, 4);
  let norm = Math.sqrt(v.reduce((a, x) => a + x * x, 0)) || 1;
  return Array.from(v, (x) => +(x / norm).toFixed(5));
}

export function cosine(a, b) {
  if (!a || !b || a.length !== b.length) return 0;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

export function meanVector(vs) {
  if (!vs.length) return null;
  const out = new Array(vs[0].length).fill(0);
  for (const v of vs) for (let i = 0; i < v.length; i++) out[i] += v[i];
  const n = Math.sqrt(out.reduce((a, x) => a + x * x, 0)) || 1;
  return out.map((x) => x / n);
}

/** Bedrock Titan 또는 Mock 임베딩. llm의 모드 판정을 공유한다. */
export class Embedder {
  constructor(llm) {
    this.llm = llm;
  }

  get model() {
    return this.llm.useBedrock() ? this.llm.cfg.embedModelId : MOCK_EMBED_MODEL;
  }

  /** @returns {Promise<{vector:number[], model:string}>} */
  async embed(text) {
    if (this.llm.useBedrock()) {
      const started = Date.now();
      try {
        const vector = await this.llm.provider.embed(text);
        if (this.llm.requested === 'auto') this.llm.available = true;
        return { vector, model: this.llm.cfg.embedModelId };
      } catch (err) {
        this.llm.log('embed', 'bedrock', this.llm.cfg.embedModelId, started, {}, String(err.message).slice(0, 300));
        if (this.llm.requested === 'bedrock') throw err;
        this.llm.markUnavailable(err);
      }
    }
    return { vector: mockEmbed(text), model: MOCK_EMBED_MODEL };
  }
}
