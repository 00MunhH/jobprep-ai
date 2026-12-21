# 09. Career Platform 연동 · 사용자/이력서 구분 설계

두 프로토타입을 비교하고, 서로의 강점을 옮겨 붙인 연동 구조를 정리합니다.
- **JobPrep AI** (이 저장소): 채용공고 조회·추천 → 준비 패키지 → 데일리 면접 연습. 여러 이력서를 다루는 **구직 코치**
- **Career Platform** (별도 로컬 프로젝트, 비공개): 한 사람의 실무 이력(`resume-master.json`)을 공개 포트폴리오와 공고 분석에 쓰는 **경력 포트폴리오**

> 이 문서에는 개인 이력 데이터를 싣지 않습니다. 예시 값은 모두 가상입니다.

## 1. 기능 비교

| 구분 | JobPrep AI | Career Platform |
|---|---|---|
| 목적 | 공고 탐색·지원 준비·면접 연습 | 실무 이력 공개 포트폴리오 · 공고 적합도 분석 |
| 이력 입력 | 마크다운 이력서·포트폴리오 업로드 → AI 파싱 | 구조화 JSON 한 개 (실명·마스킹명 함께 보관) |
| 사용자 | **여러 사용자 · 사용자별 여러 이력서** (이번 변경) | 1인 |
| 스택 | Node.js · Express · node:sqlite · Vanilla JS | Next.js(App Router) · TypeScript · Tailwind |
| LLM 호출 | Bedrock Converse, JSON 프롬프트 + 재시도, Mock 대체 | Bedrock Converse, JSON 스키마(Nova는 tool 강제) |
| 근거 검색 | **RAG**: 헤딩 단위 청크 → Titan v2 임베딩 → SQLite 저장 → 코사인 검색 | 근거 자료 전체를 프롬프트에 넣음 (자료가 작음) → **이번에 요건별 근거 후보 검색 추가** |
| 환각 방지 | 수정안 수치 보존·회사 맥락 단어 차단·루브릭 정규화 | 근거 id만 고르게 하고 출처 문구는 서버가 붙임, 확정 수치 직접 주입 → **이번에 사후 검증 추가** |
| 개인정보 | 연락처·이메일 마스킹 후 LLM 전송 | 고객사 실명 → 마스킹명 치환, 실명 잔존 시 중단(sanitizer) |
| 사용량 | `ai_logs` 테이블 | `usage.jsonl` + 비용 대시보드 |

**옮긴 것**
- Career Platform → JobPrep: 공개 이력 데이터(sanitizer 통과본)를 JobPrep 사용자로 등록해 추천·준비 패키지·면접 연습을 실제 이력으로 실행
- JobPrep → Career Platform: 사후 검증 규칙과 근거 후보 검색(RAG 방식)을 공고 분석기에 이식

## 2. 연동 구조

```mermaid
flowchart LR
  subgraph CP[Career Platform · 로컬 비공개]
    M[(resume-master.json<br/>실명 포함)] --> S[toPublicResume<br/>sanitizer]
    S --> E[data/raw/public-resume.json<br/>.gitignore]
    S --> EV[evidence.ts<br/>근거 자료]
    EV --> JD[/api/jd-analyze/]
    JD --> G[jd-guard.ts<br/>사후 검증]
    JD --> R[semantic.ts<br/>근거 후보 검색]
  end
  subgraph JP[JobPrep AI]
    E -->|scripts/import-career-platform.js| C[career-import.js<br/>이력서·포트폴리오 마크다운]
    C --> U[(사용자 · 이력서 버전<br/>SQLite)]
    U --> RAG[RAG 검색<br/>활성 이력서+포트폴리오만]
    RAG --> F[추천 · 준비 패키지 · 데일리 · 면접 · 챗]
  end
```

- 경계는 **sanitizer 통과본 한 파일**입니다. JobPrep은 `real_name`·`real_client`·`real_target` 필드가 보이면 가져오기를 중단합니다.
- 내보낸 파일과 실행 결과는 Career Platform의 `data/raw/`(Git 제외)에만 둡니다. JobPrep 저장소에는 개인 이력이 들어가지 않습니다 (DB 파일도 Git 제외).
- 변환은 형식만 바꿉니다. 확장 중인 분야(`expanding_roadmap`)는 "학습 중인 분야 (실무 경험 아님)" 섹션으로 분리해 보유 기술로 세지 않습니다.

## 3. 사용자 · 이력서 구분 (JobPrep 내부 로직)

### 3.1 요청 흐름
```
브라우저 ─ X-User-Id: 2 ─▶ Express 미들웨어
   └ 사용자 존재 확인(없으면 404) → req.ctx = { ...공용 컨텍스트, userId: 2 }
       └ 서비스 함수는 모두 ctx.userId로 조회·저장 (user_id=1 하드코딩 제거)
```
- 헤더가 없으면 1번 기본 사용자 → 기존 화면·테스트는 그대로 동작
- 화면 상단의 사용자 선택은 `localStorage.userId`에 기억하고 모든 API 요청에 헤더로 보냄. 목표 공고 선택도 사용자별 키(`targetId:<user>`)로 따로 기억

### 3.2 데이터 모델 변경
| 테이블 | 추가 컬럼 | 의미 |
|---|---|---|
| preferences | `active_resume_id` | 사용자별 활성 이력서 |
| recommendations | `resume_id` | 이 추천 회차를 만든 이력서 |
| prep_packages | `resume_id` | 이 준비 패키지를 만든 이력서 |

- 기존 DB는 시작 시 `ALTER TABLE ... ADD COLUMN`으로 자동 이전. 구분 기능 이전의 결과는 **그 사용자의 이력서가 하나뿐일 때만** 그 이력서로 채우고, 여러 개면 비워 둡니다 (추측하지 않음).
- 사용자별로 이미 있던 컬럼: `documents.user_id`, `targets.user_id`, `chat_messages.user_id`. 데일리·질문·답변·약점은 목표(target)를 통해 사용자에 묶입니다.

### 3.3 규칙
| 규칙 | 구현 |
|---|---|
| 활성 이력서 | 새 이력서를 등록하면 그것이 활성. "활성 이력서로 사용" 버튼·`PUT /api/me/active-resume`로 전환. 지정값이 없거나 남의 것이면 그 사용자의 최신 이력서 |
| RAG 근거 범위 | `searchMyDocs()` = **활성 이력서 + 그 사용자의 포트폴리오 전부**. 비활성 이력서와 다른 사용자 서류는 근거로 섞이지 않음 |
| 프로필(보유 기술) | 같은 범위의 서류 파싱 결과로만 계산 |
| 결과 기록 | 추천·준비 패키지 저장 시 `resume_id` 기록 → 이력서 버전별 비교 |
| 접근 제어 | 목표·플랜·질문·답변·약점은 `requireTarget()`로 소유자 확인, 남의 것은 404. 서류 조회·삭제도 `user_id` 조건 |
| 공용 데이터 | 채용공고·지식베이스·AI 로그는 사용자 공용 |

### 3.4 API
| 메서드 | 경로 | 설명 |
|---|---|---|
| GET | `/api/users` | 사용자 목록 (이력서·포트폴리오·목표 수) |
| POST | `/api/users` | 사용자 추가 `{name}` |
| GET | `/api/me/overview` | 현재 사용자의 **이력서별** 최근 추천·준비 패키지, 목표별 면접 연습 요약 |
| PUT | `/api/me/active-resume` | 활성 이력서 지정 `{resume_id}` |
| GET | `/api/targets/:id/prep?resume_id=` | 특정 이력서로 만든 최신 준비 패키지 |

### 3.5 화면
- 상단: 사용자 선택 + "새 사용자"
- 내 서류: 이력서마다 "활성 이력서" 표시 / 전환 버튼
- **사용자·이력서 현황**(신규): 전체 사용자 표 → 현재 사용자의 이력서별 결과 카드(최근 추천 Top3, 준비 패키지 목록) → 목표 공고별 면접 연습(데일리 수, 답변 수, 평균 점수, 남은 약점, 준비 패키지에 쓴 이력서)
- 준비 패키지 상단에 "📄 ○○ 이력서 기준" 표시

## 4. Career Platform 공고 분석기에 이식한 검증 (`src/lib/jd-guard.ts`)

모델 판정을 **낮추기만** 하고 올리지 않습니다.

| 검사 | 조건 | 처리 |
|---|---|---|
| 출처 없는 충족 | met/partial인데 유효한 근거 id가 없음 | → missing |
| 근거에 없는 수치 | 판단 근거 문장의 수치가 인용 근거·확정 수치·공고 어디에도 없음 | met → partial |
| 근거에 없는 기술 | 요건의 기술이 인용 근거에 없음 (AKS·EKS=Kubernetes 별칭, "A 또는 B"는 하나만 있으면 인정) | met → partial |
| 학습 중 분야만 근거 | 인용 근거가 모두 확장 중인 분야 | → missing |
| 놓친 갭 | 공고의 기술이 실무 근거 어디에도 없고 갭·미충족 요건에도 없음 | 갭 목록에 "규칙 검출"로 추가 |

**근거 후보 검색** (`retrieval.ts`, `semantic.ts`): 일부 충족·근거 없음 요건마다 이력 자료를 유사도순으로 2개까지 보여 줍니다.
`BEDROCK_EMBED_MODEL_ID`가 있으면 Titan 임베딩 코사인, 없거나 실패하면 글자 2-gram + 기술 사전 어휘 유사도로 자동 대체합니다 (JobPrep의 auto 모드와 같은 방식). 학습 중 분야는 후보에서 뺍니다.

## 5. 실행 방법
```powershell
# Career Platform 폴더에서: 공개용 이력 내보내기 → data/raw/public-resume.json
npm run export:public
```
```powershell
# JobPrep 폴더에서: 사용자 "Career Platform"으로 등록하고 추천~면접 연습까지 실행 (결과는 Career Platform data/raw에)
$env:AI_MODE='bedrock'; node --env-file=.env scripts/import-career-platform.js <Career Platform>\data\raw\public-resume.json --out <Career Platform>\data\raw\jobprep-result.json
```
- 이력이 바뀌어 다시 실행하면 같은 사용자 아래 **새 이력서 버전**이 생기고, 내용이 같으면 기존 것을 재사용합니다.
- `--no-run`: 서류 등록·희망조건 설정까지만. `--user 이름`: 사용자 이름 지정.
- 시드에는 경력 클라우드 공고가 없어 가상 공고 2건(`examples/cloud_job_postings/`)을 함께 가져옵니다.

## 6. 검증 결과 (2026-12-20, Bedrock Nova Pro)
- JobPrep 테스트 41건 통과: 사용자 분리(TC-A20~24), 변환(TC-U15~16) 포함
- Career Platform 테스트 17건 통과, `tsc --noEmit` 통과
- 공개 이력 가져오기 실행: 서류 2건 등록 → 추천 2건 → 준비 패키지·데일리·면접 피드백·챗까지 32초, 모두 Bedrock 처리
  - 기술 갭으로 나온 항목(공고에는 있으나 이력에 없는 기술)이 원본 데이터에 실제로 없는지 확인함
- 공고 분석기 실행(가상 클라우드 공고): 17초. 모델이 "충족"으로 본 모니터링 요건을 인용 근거에 Prometheus가 없어 "일부 충족"으로 낮춤. 모델이 "근거 없음"으로 본 Kubernetes 요건에 보유 기술 목록을 근거 후보로 제시

## 7. 한계와 다음 단계
- 사용자 구분은 **로컬 프로토타입용**입니다. 헤더로 사용자를 고르므로 인증이 없습니다. 배포하려면 로그인(예: Cognito)으로 userId를 서버가 정하도록 바꿔야 합니다.
- 공고 분석기의 검증은 기술 사전에 있는 기술만 봅니다. 사전에 없는 기술·자격 요건(연차, 학력)은 검사하지 않습니다.
- 이력서 버전 간 **차이 비교 화면**(같은 공고에 대한 두 이력서의 점수·갭 비교)은 아직 없습니다. `overview` API에 데이터는 있습니다.
- 두 프로젝트의 Bedrock 호출 코드(재시도·JSON 강제·사용량 기록)는 아직 따로입니다. 공통 패키지로 묶을 수 있습니다.
