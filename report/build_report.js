// JobPrep AI 결과보고서 빌더
// 하나의 슬라이드 명세(좌표·텍스트·이미지·표·차트)를 두 렌더러로 출력한다.
//   1) pptxgenjs → JobPrep_AI_결과보고서.pptx (테마·레이아웃·플레이스홀더·섹션 기반 구조화 덱)
//   2) HTML(동일 좌표, inch 단위) → render.mjs가 Edge로 PDF·검수용 PNG 생성
// 사용: node report/build_report.js && node report/render.mjs
const fs = require('fs');
const path = require('path');
const pptxgen = require('pptxgenjs');
const { applyTheme } = require('./lib/apply_theme.js');

const ROOT = path.resolve(__dirname, '..');
const RES = path.join(ROOT, 'examples', 'results');
const SHOT = (n) => path.join(__dirname, 'screens', n);
const OUT_PPTX = path.join(__dirname, 'JobPrep_AI_결과보고서.pptx');
const OUT_HTML = path.join(__dirname, 'build', 'deck.html');

// ---------------------------------------------------------------- 데이터 (데모 결과에서 읽음)
const J = (f) => JSON.parse(fs.readFileSync(path.join(RES, f), 'utf8'));
const parsed = J('01_resume_parsed.json');
const imported = J('02_job_import.json');
const search = J('03_semantic_search.json');
const rec = J('04_recommendations.json');
const prep = J('05_prep_package.json');
const daily = J('06_daily_and_feedback.json');
const supp = J('07_supplement_and_chat.json');
const md = fs.readFileSync(path.join(RES, 'DEMO_RESULT.md'), 'utf8');

const quoteAfter = (heading) => {
  const i = md.indexOf(heading);
  if (i < 0) return '';
  const block = md.slice(i + heading.length).split(/\n#{2,3} /)[0]; // 다음 소제목 전까지만
  return block.split('\n').filter((l) => l.startsWith('> ')).map((l) => l.slice(2)).join('\n');
};
const weakAnswer = quoteAfter('### 약한 답변');
const strongAnswer = quoteAfter('### STAR 답변');
const chatQ = (md.match(/## 10\. AI 코치 챗[\s\S]*?\*\*Q\.\*\* (.+)/) || [, ''])[1];
const logs = [...md.matchAll(/^\| (\w+) \| (bedrock|mock) \| ([^|]+) \| (\d+) \| (\d+) \| (\d+) \|$/gm)]
  .map((m) => ({ feature: m[1], mode: m[2], model: m[3].trim(), ms: +m[4], inTok: +m[5], outTok: +m[6] }));
const avgSec = logs.length ? logs.reduce((a, b) => a + b.ms, 0) / logs.length / 1000 : 0;
const sumIn = logs.reduce((a, b) => a + b.inTok, 0);
const sumOut = logs.reduce((a, b) => a + b.outTok, 0);
const allBedrock = logs.length > 0 && logs.every((l) => l.mode === 'bedrock');
const pct = (v) => `${Math.round(v * 100)}%`;
const clip = (s, n) => (String(s).length > n ? String(s).slice(0, n - 1) + '…' : String(s));
const firstSentence = (s) => String(s).split(/(?<=[.!?。])\s|\n/)[0];

// ---------------------------------------------------------------- 테마
const THEME = {
  name: 'JobPrep Indigo',
  headFontFace: 'Malgun Gothic',
  bodyFontFace: 'Malgun Gothic',
  colors: {
    dk1: '1F2937', lt1: 'FFFFFF', dk2: '1E1B4B', lt2: 'EEF2FF',
    accent1: '4F46E5', accent2: 'F59E0B', accent3: '059669', accent4: 'DC2626', accent5: 'A5B4FC', accent6: '64748B',
    hlink: '4F46E5', folHlink: '7C3AED',
  },
};
const HEX = { dk1: '1F2937', lt1: 'FFFFFF', dk2: '1E1B4B', lt2: 'EEF2FF', a1: '4F46E5', a2: 'F59E0B', a3: '059669', a4: 'DC2626', a5: 'A5B4FC', a6: '64748B' };
const W = 13.333, H = 7.5;

// ---------------------------------------------------------------- 명세 DSL
// 텍스트 문단: string | {t, b, c, s, bullet, i} | {runs:[{t,b,c,s,i}], bullet}
const T = (x, y, w, h, text, o = {}) => ({ k: 'text', x, y, w, h, text, ...o });
const BOX = (x, y, w, h, o = {}) => ({ k: 'shape', shape: 'round', x, y, w, h, ...o });
const RECT = (x, y, w, h, o = {}) => ({ k: 'shape', shape: 'rect', x, y, w, h, ...o });
const DOT = (x, y, d, label, o = {}) => ({ k: 'shape', shape: 'ellipse', x, y, w: d, h: d, fill: o.fill || 'a1', text: label, color: o.color || 'lt1', size: o.size || Math.round(d * 26), bold: true, align: 'center', valign: 'middle', ...o });
const ARROW = (x1, y1, x2, y2, o = {}) => ({ k: 'arrow', x1, y1, x2, y2, color: 'a5', width: 2, ...o });
const IMG = (x, y, w, h, file, o = {}) => ({ k: 'image', x, y, w, h, file, ...o });
const TABLE = (x, y, w, rows, o = {}) => ({ k: 'table', x, y, w, rows, ...o });
const CHART = (x, y, w, h, o) => ({ k: 'chart', x, y, w, h, ...o });

const slides = [];
let curSection = '';
const section = (title) => { curSection = title; };
const add = (layout, title, num, els, notes) => slides.push({ layout, title, num, els, notes, section: curSection });

// 카드: 연한 배경 + 헤더 + 본문
function card(x, y, w, h, head, body, o = {}) {
  const fill = o.fill || 'lt2';
  const els = [BOX(x, y, w, h, { fill, transparency: o.transparency || 0 })];
  els.push(T(x + 0.18, y + 0.12, w - 0.36, 0.4, head, { size: o.headSize || 15, bold: true, color: o.headColor || 'a1', margin: 0 }));
  els.push(T(x + 0.18, y + 0.56, w - 0.36, h - 0.68, body, { size: o.size || 13, color: 'dk1', margin: 0, para: o.para ?? 5 }));
  return els;
}
const bullets = (arr) => arr.map((t) => (typeof t === 'string' ? { t, bullet: true } : { bullet: true, ...t }));

// PNG 크기 → contain 배치
function pngSize(file) {
  const b = fs.readFileSync(file);
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}
// 스크린샷 프레임 (모티프: 둥근 인디고 테두리)
function shot(x, y, w, h, file) {
  const { w: pw, h: ph } = pngSize(SHOT(file));
  const r = Math.min((w - 0.12) / (pw / 100), (h - 0.12) / (ph / 100));
  const iw = (pw / 100) * r, ih = (ph / 100) * r;
  const fx = x + (w - iw) / 2 - 0.06, fy = y + (h - ih) / 2 - 0.06;
  return [BOX(fx, fy, iw + 0.12, ih + 0.12, { fill: 'a5', radius: 0.08 }), IMG(fx + 0.06, fy + 0.06, iw, ih, SHOT(file))];
}

// 기능 슬라이드 공통 레이아웃: 좌측 적용 기술 + 입력→결과, 우측 실제 화면
function featureSlide({ num, title, tech, io, img, caption, techH = 2.55 }) {
  const L = 0.6, LW = 5.0, RX = 5.85, RW = 12.73 - 5.85;
  const els = [
    ...card(L, 1.45, LW, techH, '적용 기술 (AI · RAG · 로직)', bullets(tech)),
    ...card(L, 1.45 + techH + 0.15, LW, 6.8 - (1.45 + techH + 0.15), '예시 데이터 → 결과', bullets(io), { headColor: 'a3' }),
    ...shot(RX, 1.45, RW, 4.35, img),
    T(RX, 5.95, RW, 0.85, caption, { size: 13, color: 'a6', margin: 0 }),
  ];
  add('CONTENT', title, num, els);
}

// ================================================================= 슬라이드
// 1. 표지
section('개요');
add('COVER', null, null, [
  T(0.8, 1.35, 6.6, 0.45, 'AI 취업 준비 코치 · 로컬 프로토타입', { size: 16, color: 'a5', margin: 0, bold: true }),
  T(0.8, 1.85, 6.6, 1.0, 'JobPrep AI', { size: 54, bold: true, color: 'lt1', margin: 0, font: 'head' }),
  T(0.8, 2.95, 6.6, 1.0, '프로젝트 소개 · 사용 방법 ·\n기능별 적용 기술 · 결과 보고서', { size: 22, color: 'lt1', margin: 0 }),
  T(0.8, 4.25, 6.6, 0.75, 'Amazon Bedrock (Nova Pro + Titan Embeddings v2) · RAG · Node.js', { size: 15, color: 'a5', margin: 0 }),
  T(0.8, 6.35, 6.6, 0.45, '2026-12-20 · 예시 데이터(가상의 지원자 김지원) 실행 결과 기준', { size: 13, color: 'a5', margin: 0 }),
  { k: 'shape', shape: 'ellipse', x: 9.6, y: 0.55, w: 3.4, h: 3.4, fill: 'a1', transparency: 55 },
  { k: 'shape', shape: 'ellipse', x: 7.35, y: 4.6, w: 1.6, h: 1.6, fill: 'a2', transparency: 30 },
  ...shot(7.6, 1.55, 5.3, 3.6, '01_dashboard.png'),
]);

// 2. 한눈에 보는 결과
const stats = [
  ['9', '핵심 AI 기능', '공고·추천·준비·면접·챗'],
  [String(logs.length), 'Bedrock 호출', `데모 1회 · 평균 ${avgSec.toFixed(1)}초`],
  ['34/34', '자동 테스트 통과', '단위 14 · API 20'],
  [String(prep.sources.length), 'RAG 근거', '준비 패키지 [S1]~[S8]'],
];
add('CONTENT', '한눈에 보는 결과', '01', [
  ...stats.flatMap(([n, l, d], i) => {
    const x = 0.6 + i * 3.1;
    return [BOX(x, 1.5, 2.85, 1.75, { fill: 'lt2' }),
      T(x + 0.2, 1.6, 2.45, 0.8, n, { size: 40, bold: true, color: 'a1', margin: 0 }),
      T(x + 0.2, 2.4, 2.45, 0.38, l, { size: 15, bold: true, color: 'dk1', margin: 0 }),
      T(x + 0.2, 2.78, 2.45, 0.35, d, { size: 12, color: 'a6', margin: 0 })];
  }),
  ...[
    ['예시 이력서 1건만 등록해도 추천 → 준비 패키지 → 데일리 플랜 → 면접 피드백 → 보충 학습까지 전 과정이 자동으로 이어집니다.', 'a1'],
    ['생성 결과에는 RAG 근거([S1]…)가 붙고, 규칙 기반 검증으로 수치 누락·사실 날조·점수 불일치를 걸러냅니다.', 'a3'],
    [`Claude 모델은 계정 정책(channel program)으로 차단되어 Amazon Nova Pro(apac 프로필)로 실행했습니다. ${allBedrock ? '데모의 모든 AI 호출이 Bedrock에서 처리되었습니다.' : ''}`, 'a2'],
  ].flatMap(([t, c], i) => [DOT(0.6, 3.65 + i * 1.05, 0.6, String(i + 1), { fill: c }), T(1.4, 3.55 + i * 1.05, 11.3, 0.8, t, { size: 16, color: 'dk1', margin: 0, valign: 'middle' })]),
]);

// 3. 문제와 목표
add('CONTENT', '왜 만들었나: 취업 준비의 네 가지 막막함', '02', [
  ...card(0.6, 1.5, 5.65, 4.6, '취업 준비생의 문제', bullets([
    '공고가 여러 사이트에 흩어져 있고 형식이 제각각이다',
    '어떤 공고가 나에게 맞는지 판단할 근거가 부족하다',
    '공고마다 이력서·자기소개서를 다시 고쳐야 한다',
    '매일 무엇을 공부·연습할지 막막하고, 답변 피드백을 받을 곳이 없다',
  ]), { size: 15, para: 10, headColor: 'a4' }),
  DOT(6.3, 3.4, 0.75, '→', { fill: 'a2', size: 22 }),
  ...card(7.1, 1.5, 5.63, 4.6, 'JobPrep AI의 해결', bullets([
    '공고 원문을 AI가 구조화하고 의미로 검색한다',
    '스킬 매칭 + 임베딩 유사도로 추천하고 이유를 설명한다',
    '내 서류를 근거(RAG)로 맞춤 수정안·자소서 초안을 만든다',
    '데일리 플랜 → 면접 피드백 → 약점 보충이 매일 순환한다',
  ]), { size: 15, para: 10, headColor: 'a3' }),
  T(0.6, 6.3, 12.1, 0.45, '범위: 로컬 프로토타입 (단일 사용자, SQLite) · 이력서 작성기는 추후 기능 · 모든 인물·기업 데이터는 가상', { size: 13, color: 'a6', margin: 0 }),
]);

// 4. 서비스 흐름
const flow = [
  ['서류 등록', '이력서·포트폴리오 → AI 파싱'], ['공고 탐색', '의미 검색 · 원문 가져오기'], ['희망조건 추천', '직군·전형·지역 → Top 5'], ['목표 공고 선택', '지원할 공고 확정'],
  ['준비 패키지', '서류·갭·수정안·자소서'], ['데일리 코치', '오늘의 과제 + 질문 5개'], ['면접 연습', '답변 → 루브릭 피드백'], ['보충 학습', '약점 미니 강의 + 퀴즈'],
];
add('CONTENT', '서비스 흐름: 등록에서 매일의 연습까지', '03', [
  ...flow.flatMap(([t, d], i) => {
    const row = Math.floor(i / 4), col = i % 4;
    const x = 0.6 + col * 3.1, y = 1.6 + row * 2.5;
    const els = [DOT(x + 1.0, y, 0.85, String(i + 1), { fill: row ? 'a3' : 'a1' }),
      T(x, y + 0.95, 2.85, 0.42, t, { size: 17, bold: true, color: 'dk1', align: 'center', margin: 0 }),
      T(x, y + 1.38, 2.85, 0.4, d, { size: 13, color: 'a6', align: 'center', margin: 0 })];
    if (col < 3) els.push(ARROW(x + 2.0, y + 0.425, x + 4.0, y + 0.425));
    return els;
  }),
  ARROW(11.325, 3.5, 2.1, 4.05, { color: 'a5', dash: true }),
  BOX(0.6, 6.25, 12.13, 0.55, { fill: 'a2', transparency: 80 }),
  T(0.8, 6.25, 11.8, 0.55, '순환: ⑦에서 85점 미만이면 보충 주제가 약점으로 쌓이고, 다음 날 ⑥ 플랜에 [약점] 질문으로 다시 출제됩니다 → ⑧로 보충', { size: 14, color: 'dk1', margin: 0, valign: 'middle' }),
]);

// 5. 아키텍처
const svc = ['documents', 'jobs', 'recommend', 'prep', 'daily', 'interview', 'chat'];
add('CONTENT', '아키텍처: 단일 Node.js 서버 + AI 파사드 + 내장 RAG', '04', [
  BOX(0.6, 1.45, 12.13, 0.6, { fill: 'lt2' }),
  T(0.6, 1.45, 12.13, 0.6, '브라우저 SPA — Vanilla JS · 해시 라우팅 · 9개 화면', { size: 15, bold: true, color: 'dk2', align: 'center', valign: 'middle', margin: 0 }),
  ARROW(6.67, 2.07, 6.67, 2.35),
  BOX(0.6, 2.37, 12.13, 0.6, { fill: 'lt2' }),
  T(0.6, 2.37, 12.13, 0.6, 'Express 5 REST API — /api/jobs · documents · recommendations · targets · chat …', { size: 15, bold: true, color: 'dk2', align: 'center', valign: 'middle', margin: 0 }),
  ARROW(6.67, 2.99, 6.67, 3.27),
  ...svc.flatMap((s, i) => {
    const w = (12.13 - 6 * 0.15) / 7, x = 0.6 + i * (w + 0.15);
    return [BOX(x, 3.29, w, 0.6, { fill: 'a1' }), T(x, 3.29, w, 0.6, s, { size: 14, bold: true, color: 'lt1', align: 'center', valign: 'middle', margin: 0 })];
  }),
  T(0.6, 3.92, 12.13, 0.3, 'services/ — 기능별 비즈니스 로직 (규칙 + LLM 호출 + 검증)', { size: 12, color: 'a6', align: 'center', margin: 0 }),
  ...[
    ['AI 파사드  llm.json()', 'bedrock · mock · auto 모드\nJSON 추출·재시도·토큰 증액\n모든 호출 ai_logs 기록'],
    ['RAG  VectorStore', '헤딩 경로 청킹 → 임베딩\n코사인 검색 · 출처 [S#] 라벨\n모델 변경 시 자동 재색인'],
    ['SQLite  node:sqlite', '16개 테이블\n문서·공고·임베딩·플랜·답변\n약점·채팅·AI 로그'],
  ].flatMap(([h, d], i) => {
    const x = 0.6 + i * 4.1;
    return [BOX(x, 4.3, 3.93, 1.35, { fill: 'lt2' }), T(x + 0.2, 4.36, 3.6, 0.38, h, { size: 15, bold: true, color: 'a1', margin: 0 }), T(x + 0.2, 4.75, 3.6, 0.85, d, { size: 12, color: 'dk1', margin: 0 })];
  }),
  ARROW(2.56, 5.67, 2.56, 5.95), ARROW(6.67, 5.67, 6.67, 5.95),
  BOX(0.6, 5.97, 8.05, 0.83, { fill: 'dk2' }),
  T(0.8, 5.97, 7.7, 0.83, [{ runs: [{ t: 'Amazon Bedrock  ', b: true, c: 'a2' }, { t: 'Converse: apac.amazon.nova-pro-v1:0', c: 'lt1' }] }, { t: 'InvokeModel: amazon.titan-embed-text-v2:0 (512차원, 정규화)', c: 'lt1' }], { size: 13, margin: 0, valign: 'middle' }),
  BOX(8.8, 5.97, 3.93, 0.83, { fill: 'a6' }),
  T(8.95, 5.97, 3.7, 0.83, [{ t: 'Mock 엔진 (오프라인)', b: true }, '규칙·템플릿 + 해시 임베딩 384d'], { size: 13, color: 'lt1', margin: 0, valign: 'middle' }),
]);

// 6. 기술 스택 & AI 모드
add('CONTENT', '기술 스택과 AI 실행 모드', '05', [
  TABLE(0.6, 1.5, 6.6, [
    ['구분', '적용 기술'],
    ['런타임', 'Node.js 26 (ESM) · Express 5'],
    ['DB', 'node:sqlite 내장 (별도 설치 없음)'],
    ['프론트엔드', 'Vanilla JS SPA · 반응형 CSS'],
    ['LLM', 'Bedrock Converse — Amazon Nova Pro (apac)'],
    ['임베딩', 'Titan Text Embeddings v2 · 512차원'],
    ['벡터 검색', 'SQLite 저장 + 메모리 코사인 유사도'],
    ['개인정보', '이메일·전화 마스킹 후 LLM 전송'],
    ['테스트', 'node:test — 단위 14 · API 20'],
  ], { colW: [1.6, 5.0], size: 13, rowH: 0.44 }),
  ...[
    ['bedrock', '항상 Bedrock 호출 (이번 보고서의 실행 모드)', 'a1'],
    ['auto', 'Bedrock 우선, 자격증명·서비스 오류 시 Mock으로 자동 전환', 'a3'],
    ['mock', '네트워크 없이 규칙·템플릿으로 동일 스키마 결과 생성', 'a6'],
  ].flatMap(([m, d, c], i) => [
    BOX(7.5, 1.5 + i * 0.8, 1.35, 0.62, { fill: c }), T(7.5, 1.5 + i * 0.8, 1.35, 0.62, m, { size: 15, bold: true, color: 'lt1', align: 'center', valign: 'middle', margin: 0 }),
    T(9.0, 1.5 + i * 0.8, 3.73, 0.62, d, { size: 13, color: 'dk1', valign: 'middle', margin: 0 }),
  ]),
  ...card(7.5, 4.0, 5.23, 2.8, '모델 선택 경위', bullets([
    'Anthropic Claude 호출 시 "channel program accounts" 정책으로 접근 불가',
    '같은 계정에서 동작을 확인한 Amazon Nova Pro 채택 (apac 추론 프로필 → APAC 리전 내 처리)',
    '.env의 BEDROCK_MODEL_ID 한 줄로 다른 모델로 교체 가능',
  ]), { headColor: 'a2', size: 13 }),
]);

// 7. 설치·실행
section('사용 방법');
add('CONTENT', '설치와 실행', '06', [
  ...[
    ['npm install', '의존성 설치 (express, AWS SDK v3)'],
    ['.env 설정', 'AWS 프로필·리전 · 모델 ID · AI_MODE'],
    ['npm run check-bedrock', 'LLM·임베딩 연결 점검'],
    ['npm start', 'http://localhost:3000 접속'],
    ['npm run demo', '예시 데이터로 전 과정 실행 → examples/results'],
    ['npm test', '34개 자동 테스트'],
  ].flatMap(([c, d], i) => {
    const y = 1.5 + i * 0.88;
    return [DOT(0.6, y + 0.06, 0.55, String(i + 1)),
      BOX(1.3, y, 4.6, 0.68, { fill: 'dk2' }),
      T(1.45, y, 4.4, 0.36, c, { size: 14, bold: true, color: 'a2', margin: 0, font: 'mono', valign: 'middle' }),
      T(1.45, y + 0.34, 4.4, 0.32, d, { size: 11.5, color: 'lt1', margin: 0 })];
  }),
  ...shot(6.2, 1.45, 6.53, 4.4, '01_dashboard.png'),
  T(6.2, 5.95, 6.53, 0.85, '대시보드 — 등록 서류·희망조건·최근 데일리·목표 공고·약점 Top·면접 점수를 한 화면에서 확인. 우측 상단 배지가 현재 AI 모드(Bedrock · Nova Pro)를 표시합니다.', { size: 13, color: 'a6', margin: 0 }),
]);

// 8. 사용 방법 (화면 흐름)
const steps = [
  ['내 서류', '이력서·포트폴리오 등록 → AI 파싱', '02_documents.png'],
  ['채용공고', '자연어 의미 검색 · 상세 AI 요약', '03_jobs_semantic.png'],
  ['공고 가져오기', '원문 붙여넣기 → 자동 구조화', '15_job_import.png'],
  ['희망조건·추천', '조건 선택 → Top 5와 추천 사유', '05_recommend.png'],
  ['준비 패키지', '서류·기술 갭·수정안·자소서', '07_prep_gap.png'],
  ['데일리 코치', '오늘의 과제와 면접 질문 5개', '11_daily.png'],
  ['면접 연습', '답변 제출 → 루브릭 피드백', '12_practice_feedback.png'],
  ['AI 코치', '내 서류 근거로 질의응답', '14_chat.png'],
];
add('CONTENT', '사용 방법: 메뉴 순서대로 8단계', '07', steps.flatMap(([t, d, f], i) => {
  const row = Math.floor(i / 4), col = i % 4;
  const x = 0.6 + col * 3.1, y = 1.4 + row * 2.75;
  return [DOT(x, y, 0.42, String(i + 1), { size: 13 }),
    T(x + 0.52, y, 2.33, 0.42, t, { size: 15, bold: true, color: 'dk1', margin: 0, valign: 'middle' }),
    ...shot(x, y + 0.5, 2.85, 1.78, f),
    T(x, y + 2.3, 2.85, 0.38, d, { size: 12, color: 'a6', margin: 0 })];
}));

// 9. 예시 데이터
add('CONTENT', '예시 데이터: 무엇을 넣고 시연했나', '08', [
  ...card(0.6, 1.45, 3.95, 4.3, '예시 이력서', [{ t: 'examples/sample_resume.md', c: 'a6', s: 12 }, ...bullets([
    '김지원 · 신입 백엔드 · 컴퓨터공학 졸업(2025.02)',
    'Java · Spring Boot · JPA · MySQL · Redis · Docker · AWS',
    '프로젝트 3개: 동네장터(4인 팀, 백엔드 리드) · 스터디메이트 · 날씨알림봇',
    '성과: 비관적 락 정합성 오류 0건 · Redis 캐시 420→95ms · N+1 쿼리 51→2 · 테스트 120개(78%)',
  ])], { size: 13 }),
  ...card(4.69, 1.45, 3.95, 4.3, '예시 포트폴리오', [{ t: 'examples/sample_portfolio.md', c: 'a6', s: 12 }, ...bullets([
    '동네장터 상세: 12주 · 4인 팀',
    '아키텍처, 주문 동시성 문제와 해결 과정',
    'SELECT FOR UPDATE 비관적 락 vs 낙관적 락 비교',
    'Redis 캐시·CI/CD 개선 수치, 회고와 향후 계획(Kubernetes 학습)',
  ])], { size: 13 }),
  ...card(8.78, 1.45, 3.95, 4.3, '예시 공고 원문', [{ t: 'examples/sample_job_posting.txt', c: 'a6', s: 12 }, ...bullets([
    '테크노바 · 신입 백엔드 엔지니어 (쇼핑 라이브 플랫폼)',
    '서울 구로구 · 정규직 · 마감 2027.01.27',
    '자격: Java 또는 Kotlin 기반 Spring Boot, RDB, CS 기초',
    '우대: Redis · Kafka · Docker · Kubernetes · 대용량 트래픽',
    'F2 공고 구조화의 입력으로 사용',
  ])], { size: 13, headColor: 'a3' }),
  BOX(0.6, 5.9, 12.13, 0.9, { fill: 'dk2' }),
  T(0.8, 5.9, 11.8, 0.9, [
    { runs: [{ t: '시드 데이터  ', b: true, c: 'a2' }, { t: '가상 기업 10곳 · 공고 13건 (백엔드·프론트·데이터·AI/ML·DevOps·모바일·풀스택, 서울·판교·부산·대전)', c: 'lt1' }] },
    { runs: [{ t: '지식베이스  ', b: true, c: 'a2' }, { t: '7문서 — 서류 가이드·자소서 작성법·STAR 기법·백엔드·클라우드/DevOps·프론트/데이터/AI·자바 CS', c: 'lt1' }] },
  ], { size: 13, margin: 0, valign: 'middle' }),
]);

// 10. 기능 맵
section('기능별 결과');
const H_ = (t) => ({ text: t, header: true });
add('CONTENT', '기능 맵: 어디에 AI를 쓰고, 어디를 규칙으로 막았나', '09', [
  TABLE(0.6, 1.45, 12.13, [
    [H_('기능'), H_('화면'), H_('LLM (Nova Pro)'), H_('RAG · 임베딩 (Titan v2)'), H_('규칙 · 로직')],
    ['F1 이력서 파싱', '내 서류', '구조화 추출', '청킹·임베딩 저장', 'PII 마스킹 · 기술 사전'],
    ['F2 공고 구조화', '채용공고', '원문 → 필드 추출', '공고 임베딩', '직군 추정 · 스킬 정규화'],
    ['F3 의미 검색·요약', '채용공고', '3줄 요약·팁 (캐시)', '질의 ↔ 공고 코사인', '직군·전형·지역 필터'],
    ['F4 희망조건 추천', '추천', 'Top 5 추천 사유', '프로필 ↔ 공고 유사도', '0.55 스킬 + 0.45 의미 · OR 요건'],
    ['F5 준비 패키지', '준비 패키지', '서류·갭·로드맵·수정안·자소서', '요건별 이력서 + 지식 [S#]', '규칙 갭 병합 · 수치 보존 검증'],
    ['F6 데일리 코치', '데일리', '과제 + 질문 5개', '공고·약점 맥락', '날짜별 멱등 · 집중 기술 순환'],
    ['F7 면접 피드백', '면접 연습', '루브릭 채점 · 모범답안', '내 이력 근거', '점수 정규화 · 약점 누적'],
    ['F8 보충 학습', '면접 연습', '미니 강의 + 퀴즈', '지식베이스 검색', '최다 약점 자동 선택'],
    ['F9 AI 코치 챗', 'AI 코치', '근거 기반 답변', '유형별 top-k (서류·공고·지식)', '출처 검증 · 최근 6턴'],
  ], { colW: [2.2, 1.45, 2.85, 2.85, 2.78], size: 12.5, rowH: 0.52, firstColBold: true }),
]);

// 11. F1
const r = parsed.resume;
featureSlide({
  num: 'F1', title: '이력서·포트폴리오 AI 파싱과 RAG 인덱싱',
  tech: [
    'Nova Pro가 이력서를 JSON 스키마로 구조화 (이름·전형·기술·프로젝트·성과)',
    '전송 전 이메일·전화번호 마스킹 (maskPII)',
    '헤딩 경로 청킹 600자·겹침 80자 → Titan v2 임베딩 → SQLite',
    '기술 사전 65개(한글 별칭)로 스킬명 정규화',
  ],
  io: [
    '입력: 김지원 이력서 + 동네장터 포트폴리오',
    `결과: 기술 ${r.skills.length}개 · 프로젝트 ${r.projects.length}개 · 성과 ${r.projects.reduce((a, p) => a + (p.achievements || []).length, 0)}건 추출`,
    `청크: 이력서 ${parsed.chunks.resume}개 · 포트폴리오 ${parsed.chunks.portfolio}개 → 이후 모든 RAG의 근거`,
    '파싱한 기술·전형이 프로필로 합쳐져 추천·갭 분석에 쓰임',
  ],
  img: '02_documents.png',
  caption: '내 서류 화면 — 등록 문서 목록과 AI 파싱 결과(보유 기술 칩, 프로젝트별 기술·성과)',
});

// 12. F2
featureSlide({
  num: 'F2', title: '공고 원문 → AI 구조화 (채용 사이트 연동 지점)',
  tech: [
    '채용 사이트 공고를 붙여넣으면 LLM이 9개 필드 추출',
    '직군 추정 + 기술 사전 정규화 → 필터·매칭에 바로 사용',
    '저장 즉시 임베딩 생성 → 검색·추천 대상에 포함',
    'AI API 활용 포인트: 형식이 제각각인 공고 정규화',
  ],
  io: [
    '입력: sample_job_posting.txt (테크노바 원문)',
    `기술스택 ${imported.tech_stack.length}개: ${imported.tech_stack.join(' · ')}`,
    `자격요건 ${imported.requirements.length} · 우대 ${imported.preferred.length} · 제출서류 ${imported.documents.length} · 마감 ${imported.deadline}`,
  ],
  img: '15_job_import.png',
  caption: '채용공고 › 공고 원문 가져오기 — "예시 불러오기" 후 가져오기를 누르면 Bedrock이 구조화하고 바로 저장합니다.',
});

// 13. F3a
featureSlide({
  num: 'F3', title: '자연어 의미 검색: 키워드가 달라도 찾는다',
  tech: [
    '질의를 Titan v2로 임베딩 → 공고 벡터와 코사인 유사도',
    '한글 질의 ↔ 영문 기술명도 의미로 매칭 (쿠버네티스 ↔ Kubernetes)',
    '직군·전형·지역 하드 필터 후 유사도순 정렬',
  ],
  techH: 2.2,
  io: [
    '질의: "쿠버네티스와 카프카를 쓰는 서버 개발"',
    ...search.slice(0, 5).map((j, i) => `${i + 1}위 ${j.company} · ${clip(j.title, 16)}  ${j.semantic_score.toFixed(3)}`),
  ],
  img: '03_jobs_semantic.png',
  caption: '채용공고 화면 — 자연어 질의 결과에 공고별 유사도가 표시됩니다. Kafka·Kubernetes를 쓰는 핀브릿지·모빌리티원이 상위에 옵니다.',
});

// 14. F3b
const fit1 = rec.items[0];
featureSlide({
  num: 'F3', title: '공고 상세: AI 3줄 요약과 내 적합도',
  tech: [
    'LLM이 3줄 요약·난이도·지원 팁 생성, 공고별 캐시로 재호출 없음',
    '적합도 = 스킬 매칭(OR 요건 처리) + 프로필 벡터 유사도',
    '보유 ✓ / 부족 ✗ 기술 칩으로 바로 확인',
  ],
  techH: 2.2,
  io: [
    `${fit1.job.company} · ${fit1.job.title}`,
    `적합도 ${pct(fit1.score)} = 스킬 ${pct(fit1.skill_score)} · 의미 유사도 ${fit1.semantic_score.toFixed(3)}`,
    `보유: ${fit1.matched.join(', ')}`,
  ],
  img: '04_job_detail_summary.png',
  caption: '공고 상세 모달 — 상단 "AI 생성 · Bedrock" 배지가 붙은 3줄 요약과 팁, 그 아래 내 적합도와 매칭 기술.',
});

// 15. F4a 추천 로직 + 차트
const recItems = rec.items.slice(0, 5);
const skillPart = recItems.map((it) => Math.round(0.55 * it.skill_score * 100));
const semPart = recItems.map((it, i) => Math.max(0, Math.round(it.score * 100) - skillPart[i]));
add('CONTENT', '희망조건 추천: 스킬 55% + 의미 45%', 'F4', [
  ...card(0.6, 1.45, 5.0, 3.1, '추천 로직', bullets([
    `하드 필터: 직군·전형·지역 → 전체 ${rec.total_jobs}건 중 ${rec.filtered}건`,
    '점수 = 0.55 × 스킬 매칭 + 0.45 × 의미 유사도',
    '"Java 또는 Kotlin" 같은 OR 요건은 하나만 있어도 충족',
    '의미 유사도: 내 서류 평균 벡터 ↔ 공고 벡터, Titan v2 분포(0.05~0.40)를 0~1로 정규화',
    '상위 5건은 LLM이 추천 사유 작성',
  ]), { size: 13 }),
  ...card(0.6, 4.7, 5.0, 2.1, '예시 조건 → 결과', bullets([
    `${rec.preferences.job_roles.join('·')} · ${rec.preferences.career_level} · ${rec.preferences.locations.join('·')} · 관심 기술 ${rec.preferences.interests.join(', ')}`,
    `1위 ${recItems[0].job.company} ${pct(recItems[0].score)} · 2위 ${recItems[1].job.company} ${pct(recItems[1].score)}`,
    `${recItems[2].job.company}는 스킬이 낮아도 의미 유사도가 가장 높아 3위`,
  ]), { headColor: 'a3' }),
  CHART(5.85, 1.45, 6.88, 3.3, {
    type: 'barStacked', labels: recItems.map((it) => it.job.company),
    series: [{ name: '스킬 기여', values: skillPart, color: '4F46E5' }, { name: '의미 기여', values: semPart, color: 'F59E0B' }],
    title: '추천 점수 구성 (점, 100점 만점)', max: 100,
  }),
  TABLE(5.85, 4.9, 6.88, [
    [H_('순위'), H_('공고'), H_('부족 기술')],
    ...recItems.map((it) => [String(it.rank), `${it.job.company} · ${clip(it.job.title, 18)}`, it.missing.length ? clip(it.missing.join(', '), 34) : '없음']),
  ], { colW: [0.6, 3.5, 2.78], size: 11.5, rowH: 0.31 }),
]);

// 16. F4b 추천 화면 + LLM 사유
add('CONTENT', '추천 결과 화면과 AI 추천 사유', 'F4', [
  ...shot(0.6, 1.45, 7.4, 4.62, '05_recommend.png'),
  T(0.6, 6.15, 7.4, 0.65, '추천 화면 — 순위·점수 막대·보유(✓)/부족(✗) 기술 칩과 사유. 목표로 선택하면 준비 패키지로 이어집니다.', { size: 13, color: 'a6', margin: 0 }),
  ...card(8.25, 1.45, 4.48, 5.35, 'AI 추천 사유 (Nova Pro)', recItems.map((it) => ({ runs: [{ t: `${it.rank}. ${it.job.company}  `, b: true, c: 'a1' }, { t: clip(it.reason, 88) }] })), { size: 12.5, para: 7 }),
]);

// 17. F5a 준비 패키지 RAG 파이프라인
const gapCount = (s) => prep.skill_gap.filter((g) => g.status === s).length;
add('CONTENT', '준비 패키지: 내 서류 근거로 만드는 지원 전략', 'F5', [
  ...[
    ['검색 ①', '공고 요건별로 이력서·포트폴리오 검색 (요건당 2개)'],
    ['검색 ②', '지식베이스: 서류 준비 가이드·자소서 작성법'],
    ['생성', `근거 [S1]~[S${prep.sources.length}] + 규칙 갭 + 수정 대상 문장 → Nova Pro`],
    ['검증', '출처 id 확인 · 원문 수치 보존 · 지원사 맥락 날조 차단 · 규칙 갭 병합'],
    ['결과', '서류 체크리스트 · 기술 갭 · 4주 로드맵 · 이력서 수정안 · 자소서'],
  ].flatMap(([h, d], i) => {
    const y = 1.5 + i * 1.04;
    const els = [DOT(0.6, y, 0.7, String(i + 1), { fill: i === 3 ? 'a2' : i === 4 ? 'a3' : 'a1' }),
      T(1.45, y - 0.02, 3.9, 0.34, h, { size: 15, bold: true, color: 'dk1', margin: 0 }),
      T(1.45, y + 0.32, 3.95, 0.6, d, { size: 12.5, color: 'a6', margin: 0 })];
    if (i < 4) els.push(ARROW(0.95, y + 0.72, 0.95, y + 1.02));
    return els;
  }),
  ...shot(5.85, 1.45, 6.88, 4.35, '07_prep_gap.png'),
  T(5.85, 5.95, 6.88, 0.85, `기술 갭 탭 — 보유 ${gapCount('보유')} · 보완 ${gapCount('보완')} · 부족 ${gapCount('부족')}${gapCount('참고') ? ` · 참고 ${gapCount('참고')}` : ''}. 규칙 매칭 결과가 LLM 판단에 빠지지 않도록 병합하고, 아래에 4주 학습 로드맵을 표시합니다.`, { size: 13, color: 'a6', margin: 0 }),
]);

// 18. F5b 이력서 수정안 before/after
const revs = prep.resume_revisions.slice(0, 3);
add('CONTENT', '맞춤 이력서 수정안: 원문 수치는 지키고 공고 키워드를 앞에', 'F5', [
  ...revs.flatMap((rv, i) => {
    const y = 1.45 + i * 1.8;
    return [BOX(0.6, y, 6.05, 1.65, { fill: 'lt2' }),
      T(0.78, y + 0.1, 5.75, 0.6, [{ runs: [{ t: '원문  ', b: true, c: 'a6' }, { t: clip(rv.original, 70), c: 'a6' }] }], { size: 12.5, margin: 0 }),
      T(0.78, y + 0.72, 5.75, 0.85, [{ runs: [{ t: '수정  ', b: true, c: 'a3' }, { t: clip(rv.revised, 90), b: true, c: 'dk1' }] }], { size: 12.5, margin: 0 })];
  }),
  ...shot(6.9, 1.45, 5.83, 3.65, '08_prep_resume.png'),
  T(6.9, 5.2, 5.83, 1.6, [
    { t: '이력서 수정안 탭 — 원문/수정/이유와 근거 출처(S#)를 함께 표시합니다.', c: 'a6' },
    { t: `이유 예: ${clip(revs[0]?.reason || '', 60)}`, c: 'dk1' },
  ], { size: 13, margin: 0, para: 6 }),
]);

// 19. F5c 자기소개서 + 출처
add('CONTENT', '자기소개서 초안과 RAG 근거 출처', 'F5', [
  ...card(0.6, 1.45, 5.75, 2.7, '자기소개서 초안 (발췌)', [{ t: clip(prep.cover_letter.replace(/\n+/g, ' '), 230), i: true }], { size: 12.5 }),
  TABLE(0.6, 4.3, 5.75, [
    [H_('ID'), H_('출처'), H_('유사도')],
    ...prep.sources.map((s) => [s.id, clip(s.label, 30), s.score.toFixed(3)]),
  ], { colW: [0.6, 4.2, 0.95], size: 10.5, rowH: 0.25 }),
  ...shot(6.6, 1.45, 6.13, 3.83, '09_prep_cover.png'),
  T(6.6, 5.4, 6.13, 1.4, `자기소개서 탭 — 근거에 있는 경험만 쓰고, 없는 내용은 "[직접 입력: …]"으로 남깁니다. 근거: 내 서류 청크 ${prep.sources.filter((s) => s.owner_type !== 'knowledge').length}개 + 지식 문서 ${prep.sources.filter((s) => s.owner_type === 'knowledge').length}개.`, { size: 13, color: 'a6', margin: 0 }),
]);

// 20. F5d 화면 모음
add('CONTENT', '준비 패키지 화면: 서류 체크리스트와 근거 출처', 'F5', [
  ...shot(0.6, 1.45, 5.95, 3.75, '06_prep_docs.png'),
  ...shot(6.78, 1.45, 5.95, 3.75, '10_prep_sources.png'),
  T(0.6, 5.3, 5.95, 1.5, `서류 체크리스트 — 공고 명시 서류 + 일반 필수 서류와 맞춤 팁. 예: ${clip(prep.documents[0]?.tips || '', 55)}`, { size: 13, color: 'a6', margin: 0 }),
  T(6.78, 5.3, 5.95, 1.5, '근거 출처 탭 — 생성에 쓰인 RAG 청크의 출처·유사도·미리보기. 결과가 어느 서류 문장에서 나왔는지 추적할 수 있습니다.', { size: 13, color: 'a6', margin: 0 }),
]);

// 21. F6 데일리
const p1 = daily.plan1, p2 = supp.plan2;
featureSlide({
  num: 'F6', title: '데일리 코치: 매일 바뀌는 과제와 면접 질문',
  tech: [
    '날짜별 1회 생성(멱등) — 다시 열어도 같은 플랜',
    '집중 기술 순환: 부족 → 보완(우대) → 보유 심화',
    '미해결 약점은 [약점] 질문으로 우선 재출제',
    'LLM이 과제 + 질문 5개(기술 2·프로젝트·인성·기업) 생성',
  ],
  io: [
    `${p1.plan_date} 집중 ${p1.focus}: ${clip(p1.tasks.map((t) => t.title).join(' / '), 60)}`,
    `${p2.plan_date} 집중 ${p2.focus}, 연속 ${p2.streak}일`,
    `약점 재출제: ${clip((p2.questions.find((q) => q.category === '약점') || p2.questions[4]).question, 58)}`,
  ],
  img: '11_daily.png',
  caption: '데일리 코치 화면 — 과제 체크와 오늘의 질문 5개. 질문마다 "연습"을 누르면 면접 연습 화면으로 이동합니다.',
});

// 22. F7a 피드백 비교 + 루브릭 차트
const fw = daily.feedback_weak, fs2 = daily.feedback_strong;
const rub = ['구체성', '논리구조', '기술정확성', '직무연관성'];
add('CONTENT', '면접 피드백: 같은 루브릭, 다른 답변', 'F7', [
  BOX(0.6, 1.45, 5.98, 2.9, { fill: 'a4', transparency: 88 }),
  T(0.8, 1.55, 4.3, 0.4, '약한 답변', { size: 15, bold: true, color: 'a4', margin: 0 }),
  T(5.0, 1.5, 1.45, 0.6, `${fw.score}점`, { size: 26, bold: true, color: 'a4', align: 'right', margin: 0 }),
  T(0.8, 2.05, 5.6, 0.6, `Q. ${clip(fw.question.question, 60)}`, { size: 12.5, bold: true, color: 'dk1', margin: 0 }),
  T(0.8, 2.7, 5.6, 1.55, [{ t: `"${clip(weakAnswer, 90)}"`, i: true }, { t: `개선: ${clip(fw.improvements[0] || '', 55)}`, c: 'a6' }], { size: 12.5, color: 'dk1', margin: 0, para: 6 }),
  BOX(6.75, 1.45, 5.98, 2.9, { fill: 'a3', transparency: 88 }),
  T(6.95, 1.55, 4.3, 0.4, 'STAR 답변 (이력서 사실 기반)', { size: 15, bold: true, color: 'a3', margin: 0 }),
  T(11.15, 1.5, 1.45, 0.6, `${fs2.score}점`, { size: 26, bold: true, color: 'a3', align: 'right', margin: 0 }),
  T(6.95, 2.05, 5.6, 0.6, `Q. ${clip(fs2.question.question, 60)}`, { size: 12.5, bold: true, color: 'dk1', margin: 0 }),
  T(6.95, 2.7, 5.6, 1.55, [{ t: `"${clip(firstSentence(strongAnswer), 90)}"`, i: true }, { t: `강점: ${clip(fs2.strengths[0] || '', 55)}`, c: 'a6' }], { size: 12.5, color: 'dk1', margin: 0, para: 6 }),
  CHART(0.6, 4.5, 6.6, 2.3, {
    type: 'bar', labels: rub,
    series: [{ name: '약한 답변', values: rub.map((k) => fw.rubric[k]), color: 'DC2626' }, { name: 'STAR 답변', values: rub.map((k) => fs2.rubric[k]), color: '059669' }],
    title: '루브릭 점수 (1~5)', max: 5,
  }),
  ...card(7.45, 4.5, 5.28, 2.3, '피드백 엔진', bullets([
    '루브릭 4항목(1~5 정수) 합계를 100점으로 환산',
    '모범답안은 내 이력 근거(RAG)의 사실·수치만 사용',
    '85점 미만 → 보충 주제를 약점으로 누적',
  ]), { size: 12.5 }),
]);

// 23. F7b 화면
add('CONTENT', '면접 연습 화면: 점수·루브릭·모범답안·보충 주제', 'F7', [
  ...shot(0.6, 1.45, 7.4, 4.62, '12_practice_feedback.png'),
  T(0.6, 6.15, 7.4, 0.65, '면접 연습 — 답변 제출 후 점수 원형, 루브릭 막대, 강점·개선점, 모범답안, 보충 주제 칩과 연습 리포트.', { size: 13, color: 'a6', margin: 0 }),
  ...card(8.25, 1.45, 4.48, 5.35, `약한 답변 피드백 (${fw.score}점)`, [
    { t: '개선점', b: true, c: 'a4' },
    ...bullets(fw.improvements.slice(0, 3).map((s) => clip(s, 48))),
    { t: '모범답안 (발췌)', b: true, c: 'a3' },
    { t: clip(fw.model_answer, 150), i: true },
  ], { size: 12.5, para: 5 }),
]);

// 24. F8 약점 루프 & 보충 학습
const sp = supp.supplement;
featureSlide({
  num: 'F8', title: '약점 루프와 보충 학습',
  tech: [
    '85점 미만 답변의 보충 주제 → 약점 테이블에 누적(횟수)',
    '다음 날 데일리 플랜에 [약점] 질문으로 재출제',
    '보충 학습: 최다 약점 자동 선택 → 지식베이스 RAG로 미니 강의 + 퀴즈',
    '해결 체크(✓)하면 이후 플랜에서 제외',
  ],
  io: [
    `누적 약점: ${clip(supp.report.weaknesses.map((w) => w.topic).join(', '), 60)}`,
    `보충 주제 "${sp.topic}" · 핵심 ${sp.key_points.length}개 · 퀴즈 ${sp.quiz.length}문항`,
    `Q. ${clip(sp.quiz[0].q, 45)}`,
  ],
  img: '13_supplement.png',
  caption: '면접 연습 › 보충 학습 — Bedrock이 지식베이스 근거로 생성한 강의와 퀴즈. 보기를 누르면 정답·해설이 표시됩니다.',
});

// 25. F9 챗
const chatAns = supp.chat.answer;
const chatLines = chatAns.split('\n').map((l) => l.replace(/^[-*#\s]+|\*\*/g, '').trim()).filter(Boolean);
const expLines = [...chatLines.filter((l) => /비관적 락/.test(l)), ...chatLines.filter((l) => /정합성 오류|0건/.test(l) && !/비관적 락/.test(l))].slice(0, 2);
featureSlide({
  num: 'F9', title: 'AI 코치 챗: 내 서류를 아는 코치',
  tech: [
    '유형별 top-k 검색: 내 서류 3 · 목표 공고 2 · 지식 3',
    '근거 문장 끝에 [S#] 표기, 실제 사용 출처만 표시',
    '"이론"과 "내 경험"을 분리 → 경험 날조 방지',
    '최근 대화 6턴을 맥락으로 유지',
  ],
  io: [
    `Q. ${clip(chatQ, 48)}`,
    ...expLines.map((l) => clip(l, 60)),
  ],
  img: '14_chat.png',
  caption: 'AI 코치 화면 — 답변 아래에 근거 출처 칩(이력서 청크·지식 문서)이 표시됩니다.',
});

// 26. 품질·성능
section('품질과 한계');
const byFeat = {};
for (const l of logs) (byFeat[l.feature] ||= []).push(l.ms);
const featNames = { parse_resume: '이력서 파싱', job_import: '공고 구조화', recommend_reason: '추천 사유', prep_package: '준비 패키지', daily_plan: '데일리 플랜', answer_feedback: '답변 피드백', supplement: '보충 학습', chat: 'AI 코치 챗' };
const featKeys = Object.keys(byFeat);
add('CONTENT', '품질과 성능: 테스트 34/34 통과, 호출당 평균 ' + avgSec.toFixed(1) + '초', 'Q', [
  BOX(0.6, 1.45, 4.6, 5.35, { fill: 'lt2' }),
  T(0.8, 1.55, 4.2, 0.4, '자동 테스트 (node:test)', { size: 15, bold: true, color: 'a1', margin: 0 }),
  T(0.8, 2.0, 4.2, 0.95, '34 / 34', { size: 44, bold: true, color: 'a3', margin: 0 }),
  T(0.8, 3.0, 4.2, 3.7, bullets([
    '단위 14: 청킹·임베딩·스킬 매칭·OR 요건·JSON 추출·PII 마스킹·토큰 증액 재시도',
    'API 20: 문서 등록 → 추천 → 목표 → 준비 패키지 → 데일리 → 답변 → 약점 → 보충 → 챗',
    'Mock 모드로 실행 → 네트워크 없이 재현 가능',
  ]), { size: 12.5, color: 'dk1', margin: 0, para: 8 }),
  CHART(5.45, 1.45, 7.28, 4.0, {
    type: 'bar', labels: featKeys.map((k) => featNames[k] || k),
    series: [{ name: '평균 응답(초)', values: featKeys.map((k) => +(byFeat[k].reduce((a, b) => a + b, 0) / byFeat[k].length / 1000).toFixed(1)), color: '4F46E5' }],
    title: '기능별 Bedrock 응답 시간 (초, 데모 1회)', horizontal: true,
  }),
  T(5.45, 5.6, 7.28, 1.2, [
    { runs: [{ t: `호출 ${logs.length}회 · 입력 ${sumIn.toLocaleString()} 토큰 · 출력 ${sumOut.toLocaleString()} 토큰`, b: true }] },
    '준비 패키지가 가장 길다(근거 8개 + 5종 결과 생성). 모든 호출에 maxTokens를 명시하고, 출력이 잘리면 1.8배로 늘려 한 번 재시도합니다.',
  ], { size: 13, color: 'dk1', margin: 0, para: 5 }),
]);

// 27. 환각 대응
const cases = [
  ['이력서 수정안', '"…응답 시간을 대폭 개선" (420→95ms 수치 누락)\n"멀티테넌트 아키텍처에서 동시성 문제 해결" (없는 경력)', '수정 대상 문장을 규칙으로 지정 · 원문 수치 보존 검사 · 지원사 맥락 단어 차단 · 실패 시 규칙 수정안으로 보충', clip(revs.find((x) => /420/.test(x.original))?.revised || revs[0]?.revised || '', 70)],
  ['AI 코치 챗', '"SERIALIZABLE 격리수준을 적용하여 해결" — 이력서에는 비관적 락', '"이론 / 내 경험" 분리 · 경험은 근거 문장만 · temperature 0.3', clip(expLines[0] || '격리수준만으로는 해결하기 어려워 비관적 락을 적용', 70)],
  ['면접 루브릭', '"직무연관성 10/5" 범위 초과, 총점과 루브릭 불일치', '1~5 정수로 정규화, 총점 = 루브릭 합계 환산', `약한 답변 ${fw.score}점 = ${rub.map((k) => fw.rubric[k]).join('/')} · STAR ${fs2.score}점 = ${rub.map((k) => fs2.rubric[k]).join('/')}`],
];
add('CONTENT', 'LLM 결과 검증: 실제로 잡아낸 세 가지 오류', 'Q', [
  ...['', '1차 실행 결과 (문제)', '대응 (코드)', '개선 후 결과'].map((h, i) => T([0.6, 2.45, 6.1, 9.4][i], 1.4, [1.7, 3.5, 3.15, 3.33][i], 0.35, h, { size: 13, bold: true, color: ['a6', 'a4', 'a1', 'a3'][i], margin: 0 })),
  ...cases.flatMap(([name, before, fix, after], i) => {
    const y = 1.85 + i * 1.65;
    return [
      DOT(0.6, y + 0.48, 0.5, String(i + 1), { size: 14 }), T(1.2, y, 1.15, 1.45, name, { size: 13, bold: true, color: 'dk1', margin: 0, valign: 'middle' }),
      BOX(2.45, y, 3.5, 1.45, { fill: 'a4', transparency: 88 }), T(2.6, y, 3.2, 1.45, before, { size: 12.5, color: 'dk1', margin: 0, valign: 'middle' }),
      BOX(6.1, y, 3.15, 1.45, { fill: 'lt2' }), T(6.25, y, 2.85, 1.45, fix, { size: 12.5, color: 'dk1', margin: 0, valign: 'middle' }),
      BOX(9.4, y, 3.33, 1.45, { fill: 'a3', transparency: 88 }), T(9.55, y, 3.03, 1.45, after, { size: 12.5, color: 'dk1', margin: 0, valign: 'middle', bold: true }),
    ];
  }),
]);

// 28. 한계와 로드맵
add('CONTENT', '한계와 다음 단계', 'Q', [
  ...card(0.6, 1.45, 5.95, 5.35, '현재 한계', bullets([
    '단일 사용자 로컬 실행, 인증 없음',
    '공고 수집은 원문 붙여넣기 (사이트 크롤링은 약관 검토 필요)',
    'LLM 결과는 실행마다 달라짐 → 검증 규칙으로 보완해도 최종 검토는 사람이',
    '벡터 검색은 메모리 코사인 (수천 건 규모까지)',
    '포트폴리오 단독 파싱 시 전형·연차를 잘못 추정한 사례(경력 1년)',
  ]), { headColor: 'a4', size: 13.5, para: 9 }),
  ...card(6.78, 1.45, 5.95, 5.35, '로드맵', bullets([
    '이력서 작성기 (요구사항의 추후 기능)',
    '채용 플랫폼 공식 API·RSS 연동, 마감 알림',
    'Bedrock Managed Knowledge Base 전환 · Guardrails로 PII 보호',
    'Claude 등 모델 접근이 열리면 동일 데모로 모델 비교 평가',
    '음성 모의면접 (Transcribe·Polly), 다중 사용자·인증',
  ]), { headColor: 'a3', size: 13.5, para: 9 }),
]);

// 29. 마무리
add('COVER', null, null, [
  T(0.8, 1.5, 8, 1.0, '산출물', { size: 40, bold: true, color: 'lt1', margin: 0 }),
  ...[
    ['docs/', '기획서 · 요구사항 · 워크플로우 · UI · 아키텍처 · DB · 테스트케이스 · AI 활용 설계 (8종)'],
    ['src/ · public/', 'Node.js 서버와 SPA — npm start로 실행'],
    ['examples/', '예시 이력서·포트폴리오·공고 + results/ 데모 결과 (Bedrock 실행)'],
    ['report/', '이 보고서 (PPTX · PDF) · 화면 캡처 15장 · 생성 스크립트'],
  ].flatMap(([a, b], i) => [
    DOT(0.8, 2.75 + i * 0.85, 0.5, String(i + 1), { fill: 'a2', color: 'dk2', size: 14 }),
    T(1.5, 2.7 + i * 0.85, 2.4, 0.6, a, { size: 17, bold: true, color: 'a2', margin: 0, valign: 'middle', font: 'mono' }),
    T(3.9, 2.7 + i * 0.85, 8.6, 0.6, b, { size: 15, color: 'lt1', margin: 0, valign: 'middle' }),
  ]),
  T(0.8, 6.3, 11.5, 0.45, 'JobPrep AI · 로컬 프로토타입 · 2026-12-20', { size: 13, color: 'a5', margin: 0 }),
]);

// ================================================================= PPTX 렌더러
async function buildPptx() {
  const pres = new pptxgen();
  pres.layout = 'LAYOUT_WIDE';
  pres.theme = { headFontFace: THEME.headFontFace, bodyFontFace: THEME.bodyFontFace };
  pres.title = 'JobPrep AI 결과보고서';
  pres.author = 'JobPrep AI';
  const C = pres.SchemeColor;
  const SC = { dk1: C.text1, lt1: C.background1, dk2: C.text2, lt2: C.background2, a1: C.accent1, a2: C.accent2, a3: C.accent3, a4: C.accent4, a5: C.accent5, a6: C.accent6 };
  const col = (n) => SC[n] || n;

  pres.defineSlideMaster({
    title: 'COVER', background: { color: C.text2 },
  });
  pres.defineSlideMaster({
    title: 'CONTENT', background: { color: C.background1 },
    objects: [
      { placeholder: { options: { name: 'title', type: 'title', x: 1.45, y: 0.42, w: 11.28, h: 0.75, fontSize: 28, bold: true, color: C.text2, valign: 'middle', margin: 0 }, text: '' } },
      { text: { text: 'JobPrep AI 결과보고서', options: { x: 0.6, y: 7.0, w: 6, h: 0.3, fontSize: 10, color: C.accent6, margin: 0 } } },
    ],
    slideNumber: { x: 12.13, y: 7.0, w: 0.6, h: 0.3, fontSize: 10, color: C.accent6, align: 'right', margin: 0 },
  });

  const runOpts = (p, base) => ({ bold: p.b ?? base.bold, italic: p.i, color: col(p.c || base.color || 'dk1'), fontSize: p.s || base.size });
  const toRuns = (text, base) => {
    const paras = (Array.isArray(text) ? text : String(text).split('\n')).map((p) => (typeof p === 'string' ? { t: p } : p));
    const out = [];
    paras.forEach((p, pi) => {
      const runs = p.runs || [{ t: p.t, b: p.b, c: p.c, s: p.s, i: p.i }];
      runs.forEach((rn, ri) => {
        const o = runOpts(rn, base);
        if (ri === 0) {
          if (p.bullet) o.bullet = { indent: 14 };
          if (base.para) o.paraSpaceAfter = base.para;
          if (base.align) o.align = base.align;
        }
        if (ri === runs.length - 1 && pi < paras.length - 1) o.breakLine = true;
        if (base.font === 'mono') o.fontFace = 'Consolas';
        out.push({ text: rn.t ?? '', options: o });
      });
    });
    return out;
  };

  const sections = new Set();
  for (const [si, s] of slides.entries()) {
    if (s.section && !sections.has(s.section)) { pres.addSection({ title: s.section }); sections.add(s.section); }
    const slide = pres.addSlide({ masterName: s.layout, sectionTitle: s.section });
    if (s.title) slide.addText(s.title, { placeholder: 'title' });
    if (s.layout === 'CONTENT' && s.num) {
      slide.addShape(pres.shapes.OVAL, { x: 0.6, y: 0.47, w: 0.65, h: 0.65, fill: { color: C.accent1 }, line: { type: 'none' }, objectName: `num-${si}` });
      slide.addText(s.num, { x: 0.6, y: 0.47, w: 0.65, h: 0.65, fontSize: 15, bold: true, color: C.background1, align: 'center', valign: 'middle', margin: 0, isTextBox: true });
    }
    for (const [ei, e] of s.els.entries()) {
      const name = `${e.k}-${si}-${ei}`;
      if (e.k === 'text') {
        slide.addText(toRuns(e.text, e), {
          x: e.x, y: e.y, w: e.w, h: e.h, fontSize: e.size || 14, color: col(e.color || 'dk1'), bold: !!e.bold, italic: !!e.i,
          align: e.align || 'left', valign: e.valign || 'top', margin: e.margin ?? 4, isTextBox: true, objectName: name,
          fontFace: e.font === 'mono' ? 'Consolas' : undefined, fit: 'none',
        });
      } else if (e.k === 'shape') {
        const shape = e.shape === 'ellipse' ? pres.shapes.OVAL : e.shape === 'round' ? pres.shapes.ROUNDED_RECTANGLE : pres.shapes.RECTANGLE;
        const opts = { x: e.x, y: e.y, w: e.w, h: e.h, fill: { color: col(e.fill || 'lt2'), transparency: e.transparency || 0 }, line: { type: 'none' }, objectName: name };
        if (e.shape === 'round') opts.rectRadius = e.radius ?? 0.12;
        if (e.text) {
          slide.addText(e.text, { ...opts, shape, fontSize: e.size, bold: e.bold, color: col(e.color), align: 'center', valign: 'middle', margin: 0 });
        } else slide.addShape(shape, opts);
      } else if (e.k === 'arrow') {
        const x = Math.min(e.x1, e.x2), y = Math.min(e.y1, e.y2);
        slide.addShape(pres.shapes.LINE, {
          x, y, w: Math.abs(e.x2 - e.x1) || 0.001, h: Math.abs(e.y2 - e.y1) || 0.001,
          flipH: e.x2 < e.x1, flipV: e.y2 < e.y1,
          line: { color: col(e.color), width: e.width, endArrowType: 'triangle', dashType: e.dash ? 'dash' : 'solid' }, objectName: name,
        });
      } else if (e.k === 'image') {
        slide.addImage({ path: e.file, x: e.x, y: e.y, w: e.w, h: e.h, objectName: name, altText: path.basename(e.file) });
      } else if (e.k === 'table') {
        const rows = e.rows.map((row, ri) => row.map((cell, ci) => {
          const c = typeof cell === 'string' ? { text: cell } : cell;
          const head = c.header || ri === 0;
          return { text: c.text, options: {
            bold: head || (e.firstColBold && ci === 0), color: head ? C.background1 : C.text1,
            fill: { color: head ? C.text2 : (ri % 2 ? C.background1 : C.background2) },
          } };
        }));
        slide.addTable(rows, {
          x: e.x, y: e.y, w: e.w, colW: e.colW, rowH: e.rowH, fontSize: e.size || 12, valign: 'middle',
          border: { type: 'solid', pt: 0.5, color: 'C7D2FE' }, margin: [0.03, 0.08, 0.03, 0.08], objectName: name,
        });
      } else if (e.k === 'chart') {
        const stacked = e.type === 'barStacked';
        const data = e.series.map((s) => ({ name: s.name, labels: e.labels, values: s.values }));
        slide.addChart(stacked ? pres.ChartType.bar : pres.ChartType.bar, data, {
          x: e.x, y: e.y, w: e.w, h: e.h, objectName: name,
          barDir: stacked || e.horizontal ? 'bar' : 'col', barGrouping: stacked ? 'stacked' : 'clustered', barGapWidthPct: 60,
          chartColors: e.series.map((s) => s.color),
          showTitle: true, title: e.title, titleFontSize: 13, titleColor: '1E1B4B', titleFontFace: '+mn-lt',
          showValue: true, dataLabelPosition: stacked ? 'ctr' : 'outEnd', dataLabelFontSize: 10, dataLabelFontFace: '+mn-lt',
          dataLabelColor: stacked ? 'FFFFFF' : '1F2937',
          showLegend: e.series.length > 1, legendPos: 'b', legendFontSize: 10, legendFontFace: '+mn-lt',
          catAxisLabelColor: '334155', valAxisLabelColor: '64748B', catAxisLabelFontSize: 11, valAxisLabelFontSize: 9,
          catAxisLabelFontFace: '+mn-lt', valAxisLabelFontFace: '+mn-lt',
          catAxisOrientation: (stacked || e.horizontal) ? 'maxMin' : 'minMax',
          valAxisMaxVal: e.max, valAxisMinVal: 0,
          valGridLine: { color: 'E2E8F0', size: 0.5 }, catGridLine: { style: 'none' },
        });
      }
    }
    if (s.notes) slide.addNotes(s.notes);
  }
  await pres.writeFile({ fileName: OUT_PPTX });
  await applyTheme(OUT_PPTX, THEME);
}

// ================================================================= HTML 렌더러 (PDF·검수용)
function esc(s) { return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
const rgba = (n, t = 0) => { const h = HEX[n] || n; const v = parseInt(h, 16); return `rgba(${v >> 16},${(v >> 8) & 255},${v & 255},${1 - t / 100})`; };
function htmlText(text, base) {
  const paras = (Array.isArray(text) ? text : String(text).split('\n')).map((p) => (typeof p === 'string' ? { t: p } : p));
  return paras.map((p, pi) => {
    const runs = p.runs || [{ t: p.t, b: p.b, c: p.c, s: p.s, i: p.i }];
    const inner = runs.map((rn) => `<span style="${rn.b ?? base.bold ? 'font-weight:700;' : ''}${rn.i ? 'font-style:italic;' : ''}${rn.c ? `color:#${HEX[rn.c]};` : ''}${rn.s ? `font-size:${rn.s}pt;` : ''}">${esc(rn.t)}</span>`).join('');
    const mb = pi < paras.length - 1 && base.para ? `margin-bottom:${base.para}pt;` : '';
    return `<p class="${p.bullet ? 'b' : ''}" style="${mb}">${inner || '&nbsp;'}</p>`;
  }).join('');
}
function htmlChart(e) {
  const stacked = e.type === 'barStacked';
  const horiz = stacked || e.horizontal;
  const max = e.max || Math.max(...e.series.flatMap((s) => s.values)) * 1.15;
  const legend = e.series.length > 1 ? `<div class="lg">${e.series.map((s) => `<span><i style="background:#${s.color}"></i>${esc(s.name)}</span>`).join('')}</div>` : '';
  let body;
  if (horiz) {
    body = `<div class="hb">${e.labels.map((l, li) => {
      const segs = stacked
        ? e.series.map((s) => `<div class="seg" style="width:${(s.values[li] / max) * 100}%;background:#${s.color}">${s.values[li] ? s.values[li] : ''}</div>`).join('')
        : `<div class="seg" style="width:${(e.series[0].values[li] / max) * 100}%;background:#${e.series[0].color}"></div><span class="ov">${e.series[0].values[li]}</span>`;
      return `<div class="row"><div class="lab">${esc(l)}</div><div class="track">${segs}</div></div>`;
    }).join('')}</div>`;
  } else {
    body = `<div class="vb">${e.labels.map((l, li) => `<div class="grp"><div class="bars">${e.series.map((s) => `<div class="vbar" style="height:${(s.values[li] / max) * 100}%;background:#${s.color}"><span>${s.values[li]}</span></div>`).join('')}</div><div class="lab">${esc(l)}</div></div>`).join('')}</div>`;
  }
  return `<div class="chart" style="left:${e.x}in;top:${e.y}in;width:${e.w}in;height:${e.h}in"><div class="ct">${esc(e.title)}</div>${body}${legend}</div>`;
}
// web=true: 원격 열람용(아티팩트) — 이미지 경로 screens/, 화면 폭에 맞춰 슬라이드 축소
function buildHtml(web = false) {
  const out = [];
  for (const [si, s] of slides.entries()) {
    const els = [];
    if (s.title) els.push(`<div class="title">${esc(s.title)}</div>`);
    if (s.layout === 'CONTENT' && s.num) els.push(`<div class="num">${esc(s.num)}</div>`);
    for (const e of s.els) {
      const pos = `left:${e.x}in;top:${e.y}in;width:${e.w}in;height:${e.h}in;`;
      if (e.k === 'text') {
        const pad = `${e.margin ?? 4}pt`;
        els.push(`<div class="t ${e.font === 'mono' ? 'mono' : ''}" style="${pos}padding:${pad};font-size:${e.size || 14}pt;color:#${HEX[e.color || 'dk1']};${e.bold ? 'font-weight:700;' : ''}${e.i ? 'font-style:italic;' : ''}text-align:${e.align || 'left'};justify-content:${{ top: 'flex-start', middle: 'center', bottom: 'flex-end' }[e.valign || 'top']}">${htmlText(e.text, e)}</div>`);
      } else if (e.k === 'shape') {
        const rad = e.shape === 'ellipse' ? '50%' : e.shape === 'round' ? `${e.radius ?? 0.12}in` : '0';
        els.push(`<div class="sh" style="${pos}border-radius:${rad};background:${rgba(e.fill || 'lt2', e.transparency || 0)};${e.text ? `color:#${HEX[e.color]};font-size:${e.size}pt;font-weight:700;` : ''}">${e.text ? esc(e.text) : ''}</div>`);
      } else if (e.k === 'arrow') {
        const dx = e.x2 - e.x1, dy = e.y2 - e.y1, len = Math.hypot(dx, dy), ang = Math.atan2(dy, dx) * 180 / Math.PI;
        els.push(`<div class="ar ${e.dash ? 'dash' : ''}" style="left:${e.x1}in;top:${e.y1}in;width:${len}in;transform:rotate(${ang}deg);--c:#${HEX[e.color]}"></div>`);
      } else if (e.k === 'image') {
        const src = web ? `screens/${path.basename(e.file)}` : path.relative(path.dirname(OUT_HTML), e.file).replace(/\\/g, '/');
        els.push(`<img class="im" style="${pos}" src="${src}" alt="${esc(path.basename(e.file, '.png'))} 화면" loading="lazy">`);
      } else if (e.k === 'table') {
        const total = e.colW.reduce((a, b) => a + b, 0);
        const rows = e.rows.map((row, ri) => `<tr style="height:${e.rowH}in">${row.map((cell, ci) => {
          const c = typeof cell === 'string' ? { text: cell } : cell;
          const head = c.header || ri === 0;
          return `<td style="width:${(e.colW[ci] / total) * 100}%;${head ? 'background:#1E1B4B;color:#fff;font-weight:700;' : `background:${ri % 2 ? '#fff' : '#EEF2FF'};${e.firstColBold && ci === 0 ? 'font-weight:700;' : ''}`}">${esc(c.text)}</td>`;
        }).join('')}</tr>`).join('');
        els.push(`<table class="tb" style="left:${e.x}in;top:${e.y}in;width:${e.w}in;font-size:${e.size || 12}pt">${rows}</table>`);
      } else if (e.k === 'chart') els.push(htmlChart(e));
    }
    if (s.layout === 'CONTENT') els.push(`<div class="foot">JobPrep AI 결과보고서</div><div class="pno">${si + 1}</div>`);
    out.push(`<section class="slide ${s.layout === 'COVER' ? 'dark' : ''}" id="s${si + 1}">${els.join('\n')}</section>`);
  }
  const webHead = web ? `<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="claude:search" content="JobPrep AI 취업 준비 AI 코치 프로토타입의 결과보고서 슬라이드 29장입니다. 프로젝트 소개, 사용 방법, 기능별 적용 기술(Amazon Bedrock·RAG)과 예시 데이터 실행 결과, 실제 화면 캡처, 품질과 한계를 위에서 아래로 넘겨 보는 프레젠테이션 덱입니다.">` : '';
  const webCss = web ? `
:root{color-scheme:light dark}
body{background:light-dark(#e2e8f0,#0f172a);padding:12px 0}
:root[data-theme=light] body{background:#e2e8f0}:root[data-theme=dark] body{background:#0f172a}
.slide{zoom:var(--z,1);margin:0 auto 14px!important;box-shadow:0 2px 12px rgba(0,0,0,.25)}` : '';
  const webJs = web ? `<script>{const f=()=>document.documentElement.style.setProperty('--z',Math.min(1,(innerWidth-16)/(${W}*96)));f();addEventListener('resize',f)}</script>` : '';
  return `<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><title>JobPrep AI 결과보고서</title>${webHead}<style>
@page{size:${W}in ${H}in;margin:0}
*{box-sizing:border-box;margin:0}
body{background:#94a3b8;font-family:'Malgun Gothic','맑은 고딕',sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.slide{position:relative;width:${W}in;height:${H}in;overflow:hidden;background:#fff;page-break-after:always;break-after:page;margin:0 auto}
.slide.dark{background:#1E1B4B}
.slide>*{position:absolute}
.title{left:1.45in;top:0.42in;width:11.28in;height:0.75in;font-size:28pt;font-weight:700;color:#1E1B4B;display:flex;align-items:center;line-height:1.15}
.num{left:0.6in;top:0.47in;width:0.65in;height:0.65in;border-radius:50%;background:#4F46E5;color:#fff;font-weight:700;font-size:15pt;display:flex;align-items:center;justify-content:center}
.t{display:flex;flex-direction:column;line-height:normal;overflow:visible;white-space:normal;word-break:keep-all;overflow-wrap:anywhere}
.t.mono,.t.mono span{font-family:Consolas,monospace}
.t p{margin:0}
.t p.b{padding-left:14pt;position:relative}
.t p.b::before{content:'•';position:absolute;left:1pt}
.sh{display:flex;align-items:center;justify-content:center;line-height:1}
.ar{height:0;border-top:2pt solid var(--c);transform-origin:0 0}
.ar.dash{border-top-style:dashed}
.ar::after{content:'';position:absolute;right:-1pt;top:-5.5pt;border-left:9pt solid var(--c);border-top:4.5pt solid transparent;border-bottom:4.5pt solid transparent}
.im{object-fit:contain}
.tb{border-collapse:collapse;table-layout:fixed;color:#1F2937;line-height:normal}
.tb td{border:0.5pt solid #C7D2FE;padding:0.03in 0.08in;vertical-align:middle;word-break:keep-all;overflow-wrap:anywhere}
.foot{left:0.6in;top:7.0in;width:6in;height:0.3in;font-size:10pt;color:#64748B}
.pno{left:12.13in;top:7.0in;width:0.6in;height:0.3in;font-size:10pt;color:#64748B;text-align:right}
.chart{display:flex;flex-direction:column;padding:0.08in 0.15in;font-size:10pt;color:#334155}
.chart .ct{font-size:13pt;color:#1E1B4B;text-align:center;margin-bottom:0.08in}
.hb{flex:1;display:flex;flex-direction:column;justify-content:space-around;border-left:0.5pt solid #CBD5E1}
.hb .row{display:flex;align-items:center;gap:0.1in;margin-left:-1.45in}
.hb .lab{width:1.35in;text-align:right;font-size:11pt;color:#334155}
.hb .track{flex:1;display:flex;align-items:center;height:0.32in;position:relative}
.hb .seg{height:100%;color:#fff;font-size:10pt;display:flex;align-items:center;justify-content:center}
.hb .ov{margin-left:0.06in;font-size:10pt;color:#1F2937}
.hb{margin-left:1.45in}
.vb{flex:1;display:flex;justify-content:space-around;align-items:stretch;border-bottom:0.5pt solid #CBD5E1}
.vb .grp{display:flex;flex-direction:column;align-items:center;width:20%}
.vb .bars{flex:1;display:flex;align-items:flex-end;gap:0.06in;width:100%;justify-content:center}
.vb .vbar{width:32%;position:relative}
.vb .vbar span{position:absolute;top:-14pt;left:0;right:0;text-align:center;font-size:10pt;color:#1F2937}
.vb .lab{font-size:11pt;margin-top:0.04in;position:relative;top:0.22in}
.vb{margin-bottom:0.25in}
.lg{display:flex;justify-content:center;gap:0.2in;margin-top:0.06in;font-size:10pt}
.lg i{display:inline-block;width:9pt;height:9pt;margin-right:4pt;vertical-align:middle}
@media screen{.slide{margin:0.2in auto;box-shadow:0 2px 12px rgba(0,0,0,.25)}}${webCss}
</style></head><body>${out.join('\n')}${webJs}</body></html>`;
}

(async () => {
  fs.mkdirSync(path.dirname(OUT_HTML), { recursive: true });
  fs.writeFileSync(OUT_HTML, buildHtml());
  // 원격 열람용 웹 버전 (claude.ai 아티팩트로 게시: index.html + screens/*.png)
  const WEB = path.join(path.dirname(OUT_HTML), 'web');
  fs.mkdirSync(path.join(WEB, 'screens'), { recursive: true });
  fs.writeFileSync(path.join(WEB, 'index.html'), buildHtml(true));
  for (const f of fs.readdirSync(path.join(__dirname, 'screens'))) fs.copyFileSync(path.join(__dirname, 'screens', f), path.join(WEB, 'screens', f));
  await buildPptx();
  console.log(`✔ ${slides.length}장 → ${path.relative(ROOT, OUT_PPTX)} , ${path.relative(ROOT, OUT_HTML)}`);
})().catch((e) => { console.error(e); process.exit(1); });
