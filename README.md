# JobPrep AI — 취업 준비 AI 도우미 (로컬 프로토타입)

내 이력서 한 장으로 **채용공고 조회 → 맞춤 추천 → 준비 패키지(서류·기술 갭·로드맵·이력서 수정안·자소서) → 매일 학습·면접 연습 → 피드백 보충**까지 이어지는 서비스의 로컬 프로토타입입니다.
LLM은 **Amazon Bedrock**(Converse API + Titan Embeddings v2)을 사용하고, 자격증명이 없으면 **Mock 모드**로 전체 플로우를 체험할 수 있습니다.
현재 계정은 Claude 접근이 차단되어 **Amazon Nova Pro**(`apac.amazon.nova-pro-v1:0`)로 실행합니다 — 모델은 `.env`의 `BEDROCK_MODEL_ID`로 교체.

**결과 보고서**: [report/JobPrep_AI_결과보고서.pdf](report/JobPrep_AI_결과보고서.pdf) · [.pptx](report/JobPrep_AI_결과보고서.pptx) — 프로젝트 소개, 사용 방법, 기능별 적용 기술, 예시 데이터 실행 결과와 실제 화면 캡처 (29장)

## 빠른 시작
```powershell
npm install
npm start          # http://localhost:3000
```
1. **내 서류** → "예시 이력서" → 등록 (포트폴리오도 "예시 포트폴리오"로 등록)
2. **희망조건·추천** → 백엔드 / 신입 / 서울·경기 → "저장 & 추천 받기"
3. 추천 1위 **목표로 선택** → **준비 패키지 생성**
4. **데일리 코치** → 오늘의 질문 "연습" → **면접 연습**에서 답변 → AI 피드백 → 보충 학습
5. **AI 코치**에게 질문 (내 서류·목표 공고·지식베이스 RAG)
6. **사용자·이력서 현황** — 상단에서 사용자를 바꾸거나 추가하고, 이력서 버전별 추천·준비 패키지·면접 결과를 비교

### 실제 채용 공고 · URL 가져오기
시드 공고 13건은 **가상**입니다. 실제 공고는 **채용공고 → 공고 가져오기**에 URL을 넣으면 페이지를 읽어 구조화하고 원본 링크를 함께 저장합니다 (내부망 주소·robots.txt 차단 경로는 읽지 않음).
2026-12-21에 찾은 실제 공고 10건(DevOps·클라우드·SRE 7, 백엔드 3)의 원본 링크: [docs/10 §1](docs/10_실제공고_URL가져오기.md)
```powershell
$env:AI_MODE='bedrock'; node --env-file=.env scripts/import-job-urls.js   # data/real_job_urls.json 일괄 가져오기
```

### 사용자 · 이력서 구분
- 사용자마다 서류·희망조건·추천·목표·면접 기록·챗이 따로 저장됩니다 (API는 `X-User-Id` 헤더, 없으면 1번 사용자).
- 사용자별 **활성 이력서**(+ 그 사용자의 포트폴리오)만 AI 근거로 쓰고, 추천·준비 패키지에는 만든 이력서가 기록됩니다.
- 로컬 프로토타입용 구분이라 인증은 없습니다. 자세한 로직: [09_CareerPlatform_연동설계 §3](docs/09_CareerPlatform_연동설계.md)

### Career Platform 이력 가져오기
별도 프로젝트 Career Platform의 공개용 이력(실명 제거본)을 사용자 "Career Platform"으로 등록하고 추천~면접 연습까지 실행합니다.
```powershell
$env:AI_MODE='bedrock'; node --env-file=.env scripts/import-career-platform.js <public-resume.json> --out <저장할 경로(Git 밖)>
```

예시 결과를 바로 보려면: [examples/results/DEMO_RESULT.md](examples/results/DEMO_RESULT.md) (`npm run demo`로 재생성)

## Bedrock 연결
```powershell
Copy-Item .env.example .env     # AI_MODE, AWS_REGION, BEDROCK_MODEL_ID 확인
aws login                        # 또는 aws configure / AWS_PROFILE
npm run check-bedrock            # Converse + Embedding 연결 확인
npm start
```
- 상단 배지에 현재 모드(`Bedrock` / `Mock`)가 표시됩니다. `auto`는 Bedrock 오류 시 Mock으로 자동 대체합니다.
- 모델 ID는 리전마다 다릅니다 → `aws bedrock list-inference-profiles --region ap-northeast-2`

## 명령어
| 명령 | 설명 |
|---|---|
| `npm start` | 서버 실행 (기본 3000) |
| `npm run dev` | 파일 변경 시 자동 재시작 |
| `npm test` | 단위·통합 테스트 46건 (Mock) |
| `npm run demo` | 예시 이력서로 전체 플로우 실행 → `examples/results/` |
| `npm run check-bedrock` | Bedrock 연결 확인 |
| `npm run reset-db` | 로컬 DB 초기화 |

### 보고서 재생성 (Bedrock 결과 기준)
```powershell
$env:AI_MODE='bedrock'; $env:DEMO_DB='report/data/report.db'; node --env-file=.env scripts/demo.js   # 데모 결과 + 보고서용 DB
node --env-file=.env report/capture.mjs     # 헤드리스 Edge로 기능별 화면 15장 캡처 → report/screens
node report/build_report.js                 # PPTX + HTML (report/ 에서 npm install 필요: pptxgenjs)
node report/render.mjs                      # HTML → PDF + 슬라이드 검수 PNG
```

## 문서
| 문서 | 내용 |
|---|---|
| [01_기획서](docs/01_기획서.md) | 문제 정의, 페르소나, 기능 맵, MVP 범위, 로드맵 |
| [02_요구사항명세서](docs/02_요구사항명세서.md) | FR/NFR, 우선순위, 제약 |
| [03_워크플로우](docs/03_워크플로우.md) | 사용자 여정, 시퀀스, 상태 다이어그램 (Mermaid) |
| [04_UI설계](docs/04_UI설계.md) | 화면 목록, 와이어프레임 |
| [05_아키텍처](docs/05_아키텍처.md) | 로컬/운영 아키텍처, AI·RAG 계층 |
| [06_DB모델링](docs/06_DB모델링.md) | ERD, 테이블, JSON 스키마 |
| [07_테스트케이스](docs/07_테스트케이스.md) | 단위·통합·수동 테스트 |
| [08_AI활용설계](docs/08_AI활용설계.md) | 채용 조회의 AI 활용 추천, 10개 AI 기능, 프롬프트 원칙 |
| [09_CareerPlatform_연동설계](docs/09_CareerPlatform_연동설계.md) | 두 프로젝트 기능 비교, 연동 구조, 사용자·이력서 구분 로직, 이식한 검증 규칙 |
| [10_실제공고_URL가져오기](docs/10_실제공고_URL가져오기.md) | **실제 공고 10건 원본 링크**, URL 가져오기 동작·안전장치 |

## 구조
```
src/ (server · routes · db · ai/ · rag/ · services/)   public/ (SPA)
data/ (시드 공고 · 지식베이스)   examples/ (예시 서류 · 결과)   test/   docs/   scripts/
```
※ 시드 기업·공고·이력서는 모두 가상의 데이터입니다. 실제 공고는 앱에서 "실제 공고" 배지와 원본 링크로 구분합니다.
