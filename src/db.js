import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ROOT } from './config.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now','localtime')));

CREATE TABLE IF NOT EXISTS documents (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL CHECK (kind IN ('resume','portfolio')),
  title TEXT NOT NULL, content TEXT NOT NULL, parsed_json TEXT, mode TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime')));

CREATE TABLE IF NOT EXISTS preferences (
  user_id INTEGER PRIMARY KEY REFERENCES users(id),
  job_roles TEXT NOT NULL DEFAULT '[]', career_level TEXT NOT NULL DEFAULT '신입',
  locations TEXT NOT NULL DEFAULT '[]', interests TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT DEFAULT (datetime('now','localtime')));

CREATE TABLE IF NOT EXISTS companies (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, industry TEXT, size TEXT,
  description TEXT, culture TEXT);

CREATE TABLE IF NOT EXISTS job_postings (
  id INTEGER PRIMARY KEY, company_id INTEGER NOT NULL REFERENCES companies(id),
  title TEXT NOT NULL, job_role TEXT NOT NULL, career_level TEXT NOT NULL,
  location TEXT NOT NULL, employment_type TEXT DEFAULT '정규직', description TEXT,
  requirements TEXT DEFAULT '[]', preferred TEXT DEFAULT '[]', tech_stack TEXT DEFAULT '[]',
  documents TEXT DEFAULT '[]', deadline TEXT, source TEXT DEFAULT 'seed', source_url TEXT,
  summary_json TEXT, created_at TEXT DEFAULT (datetime('now','localtime')));

CREATE TABLE IF NOT EXISTS embeddings (
  id INTEGER PRIMARY KEY, owner_type TEXT NOT NULL, owner_id INTEGER NOT NULL,
  chunk_index INTEGER NOT NULL, text TEXT NOT NULL, model TEXT NOT NULL, vector TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_emb_owner ON embeddings(owner_type, owner_id, model);

CREATE TABLE IF NOT EXISTS knowledge_docs (
  id INTEGER PRIMARY KEY, slug TEXT NOT NULL UNIQUE, title TEXT NOT NULL,
  category TEXT, content TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS recommendations (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, job_id INTEGER NOT NULL REFERENCES job_postings(id),
  score REAL, skill_score REAL, semantic_score REAL, matched TEXT, missing TEXT, reason TEXT,
  batch_id TEXT, created_at TEXT DEFAULT (datetime('now','localtime')));

CREATE TABLE IF NOT EXISTS targets (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, job_id INTEGER NOT NULL REFERENCES job_postings(id),
  status TEXT DEFAULT '준비중', created_at TEXT DEFAULT (datetime('now','localtime')),
  UNIQUE(user_id, job_id));

CREATE TABLE IF NOT EXISTS prep_packages (
  id INTEGER PRIMARY KEY, target_id INTEGER NOT NULL REFERENCES targets(id) ON DELETE CASCADE,
  content_json TEXT NOT NULL, mode TEXT, created_at TEXT DEFAULT (datetime('now','localtime')));

CREATE TABLE IF NOT EXISTS daily_plans (
  id INTEGER PRIMARY KEY, target_id INTEGER NOT NULL REFERENCES targets(id) ON DELETE CASCADE,
  plan_date TEXT NOT NULL, tasks_json TEXT NOT NULL, mode TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime')), UNIQUE(target_id, plan_date));

CREATE TABLE IF NOT EXISTS interview_questions (
  id INTEGER PRIMARY KEY, plan_id INTEGER NOT NULL REFERENCES daily_plans(id) ON DELETE CASCADE,
  target_id INTEGER NOT NULL, category TEXT, question TEXT NOT NULL, intent TEXT);

CREATE TABLE IF NOT EXISTS practice_answers (
  id INTEGER PRIMARY KEY, question_id INTEGER NOT NULL REFERENCES interview_questions(id) ON DELETE CASCADE,
  answer TEXT NOT NULL, score INTEGER, feedback_json TEXT, mode TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime')));

CREATE TABLE IF NOT EXISTS weaknesses (
  id INTEGER PRIMARY KEY, target_id INTEGER NOT NULL REFERENCES targets(id) ON DELETE CASCADE,
  topic TEXT NOT NULL, count INTEGER DEFAULT 1, resolved INTEGER DEFAULT 0,
  last_seen TEXT DEFAULT (datetime('now','localtime')), UNIQUE(target_id, topic));

CREATE TABLE IF NOT EXISTS chat_messages (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL,
  sources_json TEXT, created_at TEXT DEFAULT (datetime('now','localtime')));

CREATE TABLE IF NOT EXISTS ai_logs (
  id INTEGER PRIMARY KEY, feature TEXT, mode TEXT, model TEXT, latency_ms INTEGER,
  input_tokens INTEGER, output_tokens INTEGER, error TEXT,
  created_at TEXT DEFAULT (datetime('now','localtime')));
`;

export function openDb(dbPath) {
  if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
  migrate(db);
  db.prepare('INSERT OR IGNORE INTO users(id, name) VALUES (1, ?)').run('나');
  db.prepare('INSERT OR IGNORE INTO preferences(user_id) VALUES (1)').run();
  return db;
}

/**
 * 사용자·이력서별 구분용 컬럼 (기존 DB에도 안전하게 추가)
 * - preferences.active_resume_id: 사용자별 활성 이력서
 * - recommendations.resume_id / prep_packages.resume_id: 결과를 만든 이력서
 */
const MIGRATIONS = [
  ['preferences', 'active_resume_id', 'INTEGER'],
  ['recommendations', 'resume_id', 'INTEGER'],
  ['prep_packages', 'resume_id', 'INTEGER'],
  ['job_postings', 'source_checked_at', 'TEXT'], // 원본 링크를 확인한 날짜
];
function migrate(db) {
  for (const [table, col, type] of MIGRATIONS) {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
    if (!cols.includes(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`);
  }
  db.exec(`CREATE INDEX IF NOT EXISTS idx_docs_user ON documents(user_id, kind);
    CREATE INDEX IF NOT EXISTS idx_rec_user ON recommendations(user_id, resume_id);`);
  // 구분 기능 이전에 만든 결과: 그 사용자의 이력서가 하나뿐이면 그 이력서로 채운다 (여러 개면 알 수 없으므로 비워 둔다)
  const onlyResume = (userExpr) => `(SELECT MIN(id) FROM documents WHERE user_id=${userExpr} AND kind='resume'
    HAVING COUNT(*)=1)`;
  db.exec(`UPDATE recommendations SET resume_id=${onlyResume('recommendations.user_id')} WHERE resume_id IS NULL;
    UPDATE prep_packages SET resume_id=${onlyResume('(SELECT user_id FROM targets t WHERE t.id=prep_packages.target_id)')}
      WHERE resume_id IS NULL;`);
}

/** JSON 컬럼 안전 파싱 */
export const pj = (s, fallback = null) => {
  if (s == null) return fallback;
  try { return JSON.parse(s); } catch { return fallback; }
};
export const sj = (v) => JSON.stringify(v ?? null);

export function seedIfEmpty(db) {
  const count = db.prepare('SELECT COUNT(*) c FROM job_postings').get().c;
  if (count === 0) {
    const seed = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'jobs.seed.json'), 'utf8'));
    const insCo = db.prepare('INSERT OR IGNORE INTO companies(name, industry, size, description, culture) VALUES (?,?,?,?,?)');
    for (const c of seed.companies) insCo.run(c.name, c.industry, c.size, c.description, c.culture);
    for (const j of seed.jobs) insertJob(db, { ...j, source: 'seed' });
  }
  const kdir = path.join(ROOT, 'data', 'knowledge');
  if (fs.existsSync(kdir)) {
    const ins = db.prepare('INSERT OR IGNORE INTO knowledge_docs(slug, title, category, content) VALUES (?,?,?,?)');
    for (const f of fs.readdirSync(kdir).filter((f) => f.endsWith('.md'))) {
      const content = fs.readFileSync(path.join(kdir, f), 'utf8');
      const title = (content.match(/^#\s+(.+)$/m) || [, f])[1].trim();
      const category = (content.match(/^category:\s*(.+)$/m) || [, '일반'])[1].trim();
      ins.run(f.replace(/\.md$/, ''), title, category, content);
    }
  }
}

export function insertJob(db, j) {
  let co = db.prepare('SELECT id FROM companies WHERE name = ?').get(j.company);
  if (!co) {
    const r = db.prepare('INSERT INTO companies(name, industry, size, description, culture) VALUES (?,?,?,?,?)')
      .run(j.company, j.industry || null, j.size || null, j.company_description || null, j.culture || null);
    co = { id: Number(r.lastInsertRowid) };
  }
  const r = db.prepare(`INSERT INTO job_postings(company_id, title, job_role, career_level, location, employment_type,
    description, requirements, preferred, tech_stack, documents, deadline, source, source_url, source_checked_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    co.id, j.title, j.job_role, j.career_level, j.location, j.employment_type || '정규직',
    j.description || '', sj(j.requirements || []), sj(j.preferred || []), sj(j.tech_stack || []),
    sj(j.documents || []), j.deadline || null, j.source || 'seed', j.source_url || null, j.source_checked_at || null);
  return Number(r.lastInsertRowid);
}

export function getJob(db, id) {
  const row = db.prepare(`SELECT j.*, c.name company, c.industry, c.size, c.description company_description, c.culture
    FROM job_postings j JOIN companies c ON c.id = j.company_id WHERE j.id = ?`).get(id);
  return row ? hydrateJob(row) : null;
}

export function listJobs(db) {
  return db.prepare(`SELECT j.*, c.name company, c.industry, c.size, c.description company_description, c.culture
    FROM job_postings j JOIN companies c ON c.id = j.company_id ORDER BY j.id`).all().map(hydrateJob);
}

function hydrateJob(r) {
  return {
    ...r,
    requirements: pj(r.requirements, []), preferred: pj(r.preferred, []),
    tech_stack: pj(r.tech_stack, []), documents: pj(r.documents, []),
    summary: pj(r.summary_json), summary_json: undefined,
  };
}

/** 채용공고를 임베딩용 텍스트로 */
export function jobToText(j) {
  return [
    `${j.company} - ${j.title} (${j.job_role}, ${j.career_level}, ${j.location})`,
    j.description,
    `자격요건: ${j.requirements.join(' / ')}`,
    `우대사항: ${j.preferred.join(' / ')}`,
    `기술스택: ${j.tech_stack.join(', ')}`,
    j.culture ? `문화: ${j.culture}` : '',
  ].filter(Boolean).join('\n');
}
