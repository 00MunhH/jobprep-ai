/**
 * Career Platform 공개 이력 → JobPrep 사용자로 등록하고 전체 플로우 실행
 *
 *   node --env-file=.env scripts/import-career-platform.js <public-resume.json> [--user 이름] [--out 결과.json] [--no-run]
 *
 * - <public-resume.json>: Career Platform에서 `npm run export:public`으로 만든 파일 (toPublicResume 결과, 고객사 실명 없음)
 * - 사용자(--user, 기본 "Career Platform")가 없으면 만들고, 이력서 내용이 바뀌었을 때만 새 이력서 버전을 등록한다.
 *   → 같은 사용자 아래 이력서 버전별로 추천·준비 패키지를 비교할 수 있다.
 * - 결과 파일(--out)은 개인 이력이 담기므로 Git에 올리지 않는 위치(예: Career Platform의 data/raw/)에 저장할 것.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createContext } from '../src/server.js';
import { ROOT } from '../src/config.js';
import * as docs from '../src/services/documents.js';
import * as jobs from '../src/services/jobs.js';
import * as rec from '../src/services/recommend.js';
import * as prep from '../src/services/prep.js';
import * as daily from '../src/services/daily.js';
import * as iv from '../src/services/interview.js';
import * as chat from '../src/services/chat.js';
import * as scope from '../src/services/scope.js';
import { publicResumeToDocs, starAnswerFromProjects } from '../src/services/career-import.js';

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; };
const file = args.find((a, i) => !a.startsWith('--') && !['--user', '--out'].includes(args[i - 1]));
if (!file) { console.error('사용법: node --env-file=.env scripts/import-career-platform.js <public-resume.json> [--user 이름] [--out 결과.json] [--no-run]'); process.exit(1); }

const pr = JSON.parse(fs.readFileSync(file, 'utf8'));
for (const k of ['real_name', 'real_client', 'real_target']) {
  if (JSON.stringify(pr).includes(`"${k}"`)) { console.error(`중단: 공개용 데이터가 아닙니다 (${k} 필드 포함). Career Platform의 export:public 결과만 넣으세요.`); process.exit(1); }
}
const conv = publicResumeToDocs(pr);
const root = createContext();
const userName = opt('--user', 'Career Platform');
let user = root.db.prepare('SELECT id FROM users WHERE name=?').get(userName);
const ctx = Object.assign(Object.create(root), { userId: user?.id ?? scope.createUser(root, { name: userName }).id });
console.log(`사용자: ${userName} (#${ctx.userId}) · AI 모드: ${root.llm.mode} · 모델: ${root.cfg.modelId}`);

// 1) 서류 등록 (내용이 같으면 재사용)
const hash = (s) => createHash('sha1').update(s).digest('hex').slice(0, 10);
async function upsertDoc(kind, title, content) {
  const same = root.db.prepare('SELECT id FROM documents WHERE user_id=? AND kind=? AND content=? ORDER BY id DESC LIMIT 1').get(ctx.userId, kind, content);
  if (same) { console.log(`- ${kind} 변경 없음 → #${same.id} 재사용`); return same.id; }
  const d = await docs.createDocument(ctx, { kind, title, content });
  console.log(`- ${kind} 등록 #${d.id} (${d.parsed.skills.length}개 스킬, 청크 ${d.chunks}개) [${d.mode}]`);
  return d.id;
}
const today = daily.today();
const resumeId = await upsertDoc('resume', `Career Platform 이력서 ${today} (${hash(conv.resume)})`, conv.resume);
await upsertDoc('portfolio', 'Career Platform 프로젝트 포트폴리오', conv.portfolio);
scope.setActiveResume(ctx, resumeId);
docs.savePreferences(ctx, { job_roles: conv.roles, career_level: conv.careerLevel, locations: [], interests: conv.interests });
console.log(`- 희망조건: ${conv.roles.join(', ') || '전체'} · ${conv.careerLevel}(${conv.years}년) · 관심 ${conv.interests.length}개`);

if (args.includes('--no-run')) process.exit(0);

// 2) 클라우드·SRE 예시 공고 (가상) 추가 — 시드에는 DevOps 신입 공고만 있어 경력 클라우드 직군 비교용
const dir = path.join(ROOT, 'examples', 'cloud_job_postings');
for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.txt'))) {
  const text = fs.readFileSync(path.join(dir, f), 'utf8');
  const company = text.match(/회사명:\s*(.+)/)?.[1]?.trim();
  const exists = company && root.db.prepare("SELECT 1 FROM job_postings j JOIN companies c ON c.id=j.company_id WHERE c.name=? AND j.source='import'").get(company);
  if (!exists) { const j = await jobs.importJob(ctx, { text }); console.log(`- 공고 추가: ${j.company} ${j.title}`); }
}

// 3) 추천 → 목표 → 준비 패키지 → 데일리 → 면접 답변 → 챗
const t0 = Date.now();
const recs = await rec.recommend(ctx, {});
console.log(`\n추천 ${recs.items.length}건 (이력서 #${recs.resume_id})`);
for (const it of recs.items.slice(0, 5)) console.log(`  ${it.rank}. ${it.job.company} ${it.job.title} ${Math.round(it.score * 100)}% · 부족: ${it.missing.join(', ') || '-'}`);
const top = recs.items[0];
const target = prep.createTarget(ctx, top.job.id);
const pkg = await prep.generatePrep(ctx, target.id);
console.log(`\n준비 패키지 [${pkg.mode}] ${top.job.company} · 이력서 "${pkg.resume_title}"`);
console.log(`  기술 갭: ${pkg.skill_gap.map((g) => `${g.skill}(${g.status})`).join(', ')}`);
console.log(`  수정안 ${pkg.resume_revisions.length}건, 근거 ${pkg.sources.length}개`);
const plan = await daily.getOrCreateDaily(ctx, target.id);
const q = plan.questions.find((x) => x.category === '프로젝트') || plan.questions[0];
const answer = starAnswerFromProjects(q.question, pr.projects);
const fb = await iv.submitAnswer(ctx, q.id, answer);
console.log(`\n면접 연습 [${fb.mode}] Q. ${q.question}\n  점수 ${fb.score} · ${Object.entries(fb.rubric).map(([k, v]) => `${k} ${v}`).join(' / ')}`);
const c = await chat.chat(ctx, `${top.job.company} 면접에서 내 강점을 어떤 경험으로 말하면 좋을까?`);
console.log(`\n코치 챗 [${c.mode}] 출처 ${c.sources.map((s) => s.label).join(', ')}`);
console.log(`\n완료 (${((Date.now() - t0) / 1000).toFixed(1)}초) — JobPrep 화면에서 사용자 "${userName}"를 선택하면 볼 수 있습니다.`);

const out = opt('--out');
if (out) {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify({
    generated_at: new Date().toISOString(), ai_mode: root.llm.mode, model: root.cfg.modelId,
    user: { id: ctx.userId, name: userName }, resume_id: resumeId,
    recommendations: recs.items.map((i) => ({ rank: i.rank, company: i.job.company, title: i.job.title, score: i.score, matched: i.matched, missing: i.missing, reason: i.reason })),
    prep: { company: top.job.company, skill_gap: pkg.skill_gap, roadmap: pkg.roadmap, resume_revisions: pkg.resume_revisions, cover_letter: pkg.cover_letter },
    practice: { question: q.question, answer, feedback: fb },
    chat: { answer: c.answer, sources: c.sources.map((s) => s.label) },
    overview: scope.userOverview(ctx),
  }, null, 2));
  console.log(`결과 저장: ${out}`);
}
