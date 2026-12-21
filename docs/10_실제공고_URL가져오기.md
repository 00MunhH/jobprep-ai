# 10. 실제 채용 공고 · URL 가져오기

시드 공고 13건은 시연용 **가상 데이터**입니다. 실제 공고를 확인할 수 있도록 두 가지를 추가했습니다.
1. **URL로 가져오기** (FR-1.6): 공고 주소를 넣으면 페이지를 읽어 AI가 구조화하고, 원본 링크와 확인 날짜를 함께 저장
2. **실제 공고 10건**: 웹 검색으로 찾은 공고를 1번 기능으로 가져옴 (목록: [`data/real_job_urls.json`](../data/real_job_urls.json))

공고 자동 정기 수집(공식 오픈 API: 고용24 등)은 다음 단계입니다 ([01_기획서](01_기획서.md) 로드맵 v0.2).

## 1. 실제 공고 목록 (2026-12-21 확인)

> 채용 공고는 수시로 마감·수정됩니다. 지원 전 반드시 원본 링크에서 확인하세요. 아래 기술 스택은 앱이 원문에서 뽑은 값입니다.

### DevOps · 클라우드 · SRE (경력) — Career Platform 이력 기준

| 회사 | 포지션 | 근무지 | 마감 | 주요 기술 | 원본 공고 |
|---|---|---|---|---|---|
| 토스뱅크 | DevOps Engineer | 페이지에 표기 없음 | **2026-12-27** | Kubernetes, Istio | [toss.im](https://toss.im/career/job-detail?job_id=7757550003) |
| 토스플레이스 | DevOps Engineer | 페이지에 표기 없음 | 표기 없음 | AWS, Kubernetes, Istio, Prometheus, Thanos, Grafana | [toss.im](https://toss.im/career/job-detail?job_id=7528489003) |
| 토스인컴 | DevOps Engineer | 페이지에 표기 없음 | 표기 없음 | AWS, Kubernetes, Helm, Terraform, Prometheus, Grafana | [toss.im](https://toss.im/career/job-detail?job_id=7588111003) |
| 피처링 | [프로덕트] DevOps | 서울 강남구 | 표기 없음 (게시 2026-06) | AWS, ECS, EKS, CodePipeline, CloudWatch, Datadog | [원티드](https://www.wanted.co.kr/wd/366660) |
| 피에프씨테크놀로지스 | DevOps Engineer | 서울 서초구 | 표기 없음 (게시 2026-10) | AWS, GCP, Terraform, Kubernetes | [원티드](https://www.wanted.co.kr/wd/367602) |
| 테크에이스 | 클라우드 인프라 엔지니어 | 서울 서초구 | 표기 없음 (게시 2023-02, 오래됨) | AWS, EKS/ECS, Linux, Terraform | [원티드](https://www.wanted.co.kr/wd/144597) |
| 브레이브모바일(숨고) | SRE | 서울 강남구 | 확인 필요 | AWS, Kubernetes, Docker, Prometheus, Grafana | [랠릿](https://www.rallit.com/positions/1567) |

### 백엔드 — 김지원 예시(Java/Spring 신입) 기준

| 회사 | 포지션 | 근무지 | 경력 | 마감 | 주요 기술 | 원본 공고 |
|---|---|---|---|---|---|---|
| 오올블루 | 백엔드 개발자 (신입 + 5년차) | 서울 광진구 | 신입/경력 | 상시 (게시 2026-06) | Spring Boot, Java, PostgreSQL, Elasticsearch | [채용 페이지](https://about.oh-allblue.com/careers/backend-developer/) |
| 애자일소다 | Backend Engineer | 서울 강남구 | 경력 | **2027-01-31** | (원문에 기술명 적음) | [원티드](https://www.wanted.co.kr/wd/403321) |
| 인투씨엔에스 | B2C 백엔드 개발자 (3-5년) | 경기 용인시 | 경력 | 표기 없음 (게시 2026-09) | Java, Spring Boot, MariaDB, Docker | [원티드](https://www.wanted.co.kr/wd/376431) |

- 검색에서 찾았지만 **마감일이 지나 제외**: 아임웹 SRE(2026-04-10), 포스타입 백엔드(원티드 2026-11-25), 렌트리 DevOps(2026-11-05), 모요 DevOps(2026-09-23), 토스인슈어런스 DevOps(2026-09-23) 등
- 서울·신입 Java/Spring 조건에 맞으면서 현재 열려 있는 공고는 많지 않았습니다. 신입 공고는 마감 주기가 짧으므로 앱의 URL 가져오기로 수시로 추가하는 방식을 권합니다.

### 앱에서 보기
- **채용공고** 화면의 "실제 공고만" 체크 → 위 10건만 표시. 목록에 "실제 공고" 배지, 시드는 "가상" 배지
- 공고 **상세** → "원본 공고 보기 ↗" 링크와 확인 날짜
- 다시 넣기: `$env:AI_MODE='bedrock'; node --env-file=.env scripts/import-job-urls.js` (같은 URL은 건너뜀)

## 2. URL 가져오기 동작 (`src/services/fetch-job.js`)

```
URL 입력 ─▶ 주소 검사 ─▶ robots.txt 확인 ─▶ 페이지 1회 요청 ─▶ 본문 추출 ─▶ AI 구조화(기존 FR-1.4) ─▶ 저장(+원본 링크·확인일)
```

| 단계 | 처리 |
|---|---|
| 중복 | 같은 원본 링크가 이미 있으면 페이지를 다시 읽지 않고 기존 공고를 돌려줌 |
| 주소 검사 | http/https만. 내부망·루프백·링크로컬(169.254.x 클라우드 메타데이터 포함) 주소 차단. 호스트 이름은 DNS로 풀어 확인하고, 리다이렉트마다 다시 검사(최대 3회) |
| robots.txt | `User-agent: *` 규칙이 막은 경로는 읽지 않고 "본문을 붙여넣으세요" 안내 |
| 요청 제한 | 10초 제한, 2MB 제한, HTML/텍스트만. 사용자가 누른 한 건만 요청(목록 크롤링 없음). 일괄 스크립트는 요청 간 1.5초 간격 |
| 본문 추출 | ① 검색엔진용 구조화 데이터(schema.org `JobPosting` JSON-LD)가 있으면 우선 사용 — 회사·포지션·근무지·마감일이 정확 ② 없으면 `<main>`/`<article>` 본문 ③ 그 외 전체 본문. 스크립트·메뉴·푸터 제거, EUC-KR 등 문자셋 처리 |
| 실패 안내 | 로그인 필요·스크립트로 그리는 페이지(본문 150자 미만), 404, 403 → 원문 붙여넣기 + URL 입력 안내 |
| 저장 | AI가 정리한 필드(요건·우대·기술스택·서류·마감)와 원본 링크·확인 날짜만 저장. 원문 HTML은 저장하지 않음 |

**확인한 사이트**: 원티드·회사 채용 페이지(JSON-LD), 토스 채용·랠릿·점핏(본문 추출)은 읽힘. 일부 원티드 공고와 슈퍼루키(403)는 읽히지 않아 붙여넣기로 대체해야 함.

### API
```
POST /api/jobs/import
{ "url": "https://..." }                 → 페이지를 읽어 가져오기 (201, 이미 있으면 200 + duplicate:true)
{ "text": "원문", "url": "https://..." }  → 붙여넣은 원문을 쓰고 URL은 원본 링크로만 저장
```

## 3. 데이터 · 표시
- `job_postings.source` : `seed`(가상) / `import`(붙여넣기) / `url`(URL로 읽음)
- `job_postings.source_url`, `source_checked_at`(새 컬럼, 시작 시 자동 추가)
- 배지: 원본 링크 있음 → "실제 공고", seed → "가상", 그 외 → "붙여넣기"

## 4. 한계
- 근무지가 페이지에 없으면(토스 공고) "미정"으로 저장되어 근무지 필터에 걸리지 않습니다.
- 회사 공통 기술 목록이 본문에 함께 있으면(토스플레이스) 직무와 무관한 기술도 기술 스택에 들어갑니다.
- 마감 여부는 가져온 시점 기준입니다. 정기 재확인(링크 상태 점검)은 공식 API 수집과 함께 다음 단계에서 붙입니다.
