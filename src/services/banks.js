// Mock 모드용 학습 커리큘럼·질문 은행 (Bedrock 모드에서는 LLM이 생성)

export const CURRICULUM = {
  'Java': ['JVM 메모리 구조와 GC', '컬렉션 프레임워크 내부 구조(HashMap)', '동시성: synchronized, volatile, ExecutorService', 'Stream API와 함수형 인터페이스'],
  'Spring Boot': ['IoC/DI와 Bean 생명주기', 'AOP와 @Transactional 동작 원리(프록시)', 'Spring MVC 요청 처리 흐름', '테스트: @SpringBootTest vs 슬라이스 테스트'],
  'Spring': ['IoC/DI와 Bean 스코프', 'AOP 프록시 방식', 'Spring Security 필터 체인'],
  'JPA': ['영속성 컨텍스트와 1차 캐시', 'N+1 문제와 fetch join', '지연 로딩과 프록시', '낙관적/비관적 락'],
  'MySQL': ['인덱스(B+Tree)와 실행계획 읽기', '트랜잭션 격리수준과 MVCC', '데드락 원인과 대응', '정규화와 반정규화'],
  'PostgreSQL': ['인덱스 종류(B-Tree, GIN)', 'MVCC와 VACUUM', 'EXPLAIN ANALYZE 읽기'],
  'Redis': ['자료구조와 활용 사례', '캐시 전략(Cache-Aside, Write-Through)', '분산 락과 TTL', '캐시 스탬피드 대응'],
  'Kafka': ['토픽·파티션·컨슈머 그룹', '전달 보장(at-least-once, exactly-once)', '오프셋 커밋과 리밸런싱', '이벤트 기반 아키텍처 설계'],
  'Docker': ['이미지 레이어와 Dockerfile 최적화', '컨테이너 네트워크/볼륨', '멀티 스테이지 빌드'],
  'Kubernetes': ['Pod·Deployment·Service 기본', 'ConfigMap/Secret과 설정 관리', 'HPA 오토스케일링', 'Ingress와 롤링 업데이트'],
  'AWS': ['VPC·서브넷·보안그룹', 'EC2 vs ECS vs Lambda 선택', 'RDS 고가용성(Multi-AZ)', 'S3와 CloudFront'],
  'CI/CD': ['GitHub Actions 워크플로 작성', '블루그린/카나리 배포', '테스트 자동화 파이프라인'],
  'Terraform': ['State 관리와 원격 백엔드', '모듈화', 'plan/apply 워크플로'],
  'React': ['렌더링과 Reconciliation', 'Hooks(useEffect 의존성, useMemo)', '상태관리(Context, Zustand, React Query)', '성능 최적화(memo, 코드 스플리팅)'],
  'TypeScript': ['제네릭과 유틸리티 타입', '타입 좁히기', '타입 설계 패턴'],
  'Next.js': ['SSR/SSG/ISR 차이', 'App Router와 서버 컴포넌트', '캐싱 전략'],
  'JavaScript': ['이벤트 루프와 비동기', '클로저와 스코프', '프로토타입과 this'],
  'Python': ['GIL과 동시성(asyncio, multiprocessing)', '제너레이터와 이터레이터', '데코레이터'],
  'Spark': ['RDD vs DataFrame', '셔플과 파티셔닝', '지연 평가와 실행 계획'],
  'Airflow': ['DAG 설계와 멱등성', '스케줄링·백필', '센서와 XCom'],
  'SQL': ['윈도우 함수', '조인 최적화', '서브쿼리 vs CTE'],
  'PyTorch': ['텐서와 autograd', '학습 루프와 DataLoader', '모델 저장·서빙'],
  'LLM': ['프롬프트 엔지니어링 기본', 'RAG 파이프라인(청킹·임베딩·검색)', 'LLM 평가 방법', '토큰·비용 최적화'],
  'RAG': ['청킹 전략', '하이브리드 검색과 리랭킹', 'RAG 평가(정확도·근거성)'],
  'MSA': ['서비스 분리 기준', '분산 트랜잭션과 Saga', '서비스 간 통신(REST, gRPC, 메시징)'],
  'Testing': ['단위/통합/E2E 테스트 구분', '테스트 더블(Mock, Stub)', 'TDD 사이클'],
  'Linux': ['프로세스·스레드와 시그널', '파일 권한과 디스크', '네트워크 진단 명령'],
};

export const TECH_QUESTIONS = {
  'Java': ['HashMap의 내부 동작과 해시 충돌 해결 방법을 설명해 주세요.', 'GC의 동작 방식과 Stop-the-world를 줄이는 방법은?'],
  'Spring Boot': ['@Transactional이 프록시 기반으로 동작할 때 생기는 주의점은 무엇인가요?', 'Spring의 DI가 주는 이점과 생성자 주입을 권장하는 이유는?'],
  'Spring': ['Bean의 생명주기와 스코프를 설명해 주세요.'],
  'JPA': ['JPA N+1 문제가 무엇이고 어떻게 해결하나요?', '영속성 컨텍스트의 장점은 무엇인가요?'],
  'MySQL': ['트랜잭션 격리수준 4가지와 각각 발생할 수 있는 문제를 설명해 주세요.', '인덱스를 걸었는데도 사용되지 않는 경우는 언제인가요?'],
  'PostgreSQL': ['MVCC가 동시성을 어떻게 보장하는지 설명해 주세요.'],
  'Redis': ['캐시와 DB 간 데이터 정합성을 어떻게 유지하나요?', 'Redis가 싱글 스레드인데도 빠른 이유는?'],
  'Kafka': ['Kafka에서 메시지 순서를 보장하려면 어떻게 해야 하나요?', '컨슈머 장애 시 메시지 중복 처리는 어떻게 막나요?'],
  'Docker': ['컨테이너와 VM의 차이를 설명해 주세요.', 'Docker 이미지 크기를 줄이는 방법은?'],
  'Kubernetes': ['Deployment와 StatefulSet의 차이는 무엇인가요?', 'Pod가 CrashLoopBackOff 상태일 때 어떻게 디버깅하나요?'],
  'AWS': ['고가용성 웹 서비스를 AWS에서 어떻게 설계하겠습니까?', '보안그룹과 NACL의 차이는?'],
  'React': ['useEffect의 의존성 배열을 잘못 쓰면 어떤 문제가 생기나요?', '불필요한 리렌더링을 줄이는 방법은?'],
  'TypeScript': ['any와 unknown의 차이는 무엇인가요?'],
  'Next.js': ['SSR과 CSR의 장단점과 선택 기준은?'],
  'JavaScript': ['이벤트 루프와 마이크로태스크 큐를 설명해 주세요.'],
  'Python': ['GIL이 무엇이고 멀티스레딩에 어떤 영향을 주나요?'],
  'Spark': ['Spark에서 셔플이 성능에 미치는 영향과 줄이는 방법은?'],
  'Airflow': ['멱등한 DAG를 설계해야 하는 이유는 무엇인가요?'],
  'LLM': ['LLM 환각(hallucination)을 줄이기 위한 방법을 설명해 주세요.', 'RAG의 검색 품질을 어떻게 평가하고 개선하나요?'],
  'MSA': ['모놀리식에서 MSA로 전환할 때 고려할 점은?'],
};

export const BEHAVIOR_QUESTIONS = [
  '팀 프로젝트에서 의견 충돌이 있었을 때 어떻게 해결했나요?',
  '가장 어려웠던 기술적 문제와 해결 과정을 STAR 방식으로 말씀해 주세요.',
  '실패했던 경험과 그로부터 배운 점은 무엇인가요?',
  '새로운 기술을 빠르게 학습했던 경험을 말씀해 주세요.',
  '마감 기한이 촉박할 때 우선순위를 어떻게 정하나요?',
  '본인의 단점과 그것을 보완하기 위한 노력은 무엇인가요?',
  '동료에게 피드백을 주거나 받았던 경험을 이야기해 주세요.',
];

export function genericTechQuestion(skill) {
  return `${skill}을(를) 사용해 본 경험과 핵심 동작 원리를 설명해 주세요.`;
}
