import { chunkText } from './chunk.js';
import { cosine, meanVector } from './embed.js';
import { listJobs, jobToText, pj } from '../db.js';

/** SQLite 기반 로컬 벡터 스토어 (owner_type: resume | portfolio | job | knowledge) */
export class VectorStore {
  constructor(db, embedder) {
    this.db = db;
    this.embedder = embedder;
  }

  /** 소유 객체 텍스트를 청크·임베딩해 저장(해당 모델의 기존 벡터 교체) */
  async index(ownerType, ownerId, text, { chunk = true } = {}) {
    const chunks = chunk ? chunkText(text) : [text];
    const rows = [];
    for (const c of chunks) rows.push({ text: c, ...(await this.embedder.embed(c)) });
    const model = rows[0]?.model || this.embedder.model;
    this.db.prepare('DELETE FROM embeddings WHERE owner_type=? AND owner_id=? AND model=?').run(ownerType, ownerId, model);
    const ins = this.db.prepare('INSERT INTO embeddings(owner_type, owner_id, chunk_index, text, model, vector) VALUES (?,?,?,?,?,?)');
    rows.forEach((r, i) => ins.run(ownerType, ownerId, i, r.text, r.model, JSON.stringify(r.vector)));
    return rows.length;
  }

  remove(ownerType, ownerId) {
    this.db.prepare('DELETE FROM embeddings WHERE owner_type=? AND owner_id=?').run(ownerType, ownerId);
  }

  /** 현재 임베딩 모델 기준 누락된 인덱스를 채운다 (모델 전환 대비) */
  async ensureIndex(model = this.embedder.model) {
    const has = (type, id) => !!this.db.prepare(
      'SELECT 1 FROM embeddings WHERE owner_type=? AND owner_id=? AND model=? LIMIT 1').get(type, id, model);
    let n = 0;
    for (const j of listJobs(this.db)) if (!has('job', j.id)) { await this.index('job', j.id, jobToText(j), { chunk: false }); n++; }
    for (const d of this.db.prepare('SELECT id, kind, content FROM documents').all()) {
      if (!has(d.kind, d.id)) { await this.index(d.kind, d.id, d.content); n++; }
    }
    for (const k of this.db.prepare('SELECT id, content FROM knowledge_docs').all()) {
      if (!has('knowledge', k.id)) { await this.index('knowledge', k.id, k.content); n++; }
    }
    return n;
  }

  /**
   * 의미 검색
   * @param {string} query
   * @param {{types?:string[], ownerIds?:number[], k?:number, minScore?:number}} opt
   */
  async search(query, { types, ownerIds, k = 5, minScore = -1 } = {}) {
    const { vector, model } = await this.embedder.embed(query);
    await this.ensureIndex(model);
    let sql = 'SELECT owner_type, owner_id, chunk_index, text, vector FROM embeddings WHERE model = ?';
    const args = [model];
    if (types?.length) { sql += ` AND owner_type IN (${types.map(() => '?').join(',')})`; args.push(...types); }
    if (ownerIds?.length) { sql += ` AND owner_id IN (${ownerIds.map(() => '?').join(',')})`; args.push(...ownerIds); }
    return this.db.prepare(sql).all(...args)
      .map((r) => ({ owner_type: r.owner_type, owner_id: r.owner_id, chunk_index: r.chunk_index, text: r.text,
        score: +cosine(vector, pj(r.vector, [])).toFixed(4) }))
      .filter((r) => r.score >= minScore)
      .sort((a, b) => b.score - a.score)
      .slice(0, k);
  }

  /** 객체 전체를 대표하는 평균 벡터 */
  async ownerVector(ownerType, ownerId) {
    const model = this.embedder.model;
    await this.ensureIndex(model);
    const vs = this.db.prepare('SELECT vector FROM embeddings WHERE owner_type=? AND owner_id=? AND model=?')
      .all(ownerType, ownerId, model).map((r) => pj(r.vector, []));
    return meanVector(vs);
  }
}

/** 근거 청크에 [S1].. 식별자를 붙여 프롬프트용 블록과 출처 메타를 만든다 */
export function buildContext(hits, labeler = defaultLabel) {
  const sources = hits.map((h, i) => ({
    id: `S${i + 1}`, owner_type: h.owner_type, owner_id: h.owner_id, chunk_index: h.chunk_index,
    label: labeler(h), score: h.score, preview: h.text.slice(0, 160),
  }));
  const block = hits.map((h, i) => `[S${i + 1}] (${sources[i].label})\n${h.text}`).join('\n\n');
  return { block, sources };
}

function defaultLabel(h) {
  const names = { resume: '이력서', portfolio: '포트폴리오', job: '공고', knowledge: '지식' };
  return `${names[h.owner_type] || h.owner_type}#${h.owner_id}-${h.chunk_index + 1}`;
}

/** 중복 제거 병합 */
export function dedupeHits(hits) {
  const seen = new Set();
  return hits.filter((h) => {
    const key = `${h.owner_type}:${h.owner_id}:${h.chunk_index}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
