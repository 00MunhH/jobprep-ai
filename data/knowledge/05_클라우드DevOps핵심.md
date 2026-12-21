# 클라우드·DevOps 면접 핵심
category: 기술

## Docker
- 컨테이너는 호스트 커널을 공유하는 격리된 프로세스, VM보다 가볍다
- 이미지 레이어 캐시를 활용하도록 변경이 적은 명령을 Dockerfile 위쪽에 둔다
- 멀티 스테이지 빌드로 런타임 이미지 크기 축소

## Kubernetes
- Pod: 배포 최소 단위, Deployment: 무상태 앱의 복제·롤링 업데이트
- StatefulSet: 고정 네트워크 ID와 영구 볼륨이 필요한 상태 저장 앱
- Service: Pod 집합에 대한 안정적인 접근점(ClusterIP, NodePort, LoadBalancer)
- HPA: CPU/메모리 또는 커스텀 메트릭 기반 자동 확장
- CrashLoopBackOff 디버깅: kubectl describe pod, kubectl logs --previous, 리소스 limit·probe 설정 확인

## Kafka
- 토픽은 파티션으로 나뉘며 파티션 내에서만 순서가 보장된다
- 같은 키는 같은 파티션으로 → 키 기반 순서 보장
- 컨슈머 그룹 내 파티션은 하나의 컨슈머만 소비
- at-least-once 환경에서는 컨슈머 멱등 처리(처리 이력 테이블, 유니크 키)가 필요

## CI/CD
- CI: 커밋마다 빌드·테스트 자동화
- CD: 블루그린(전환 즉시 롤백 가능), 카나리(일부 트래픽 먼저)
- GitHub Actions: workflow → job → step, 시크릿은 Secrets에 저장

## AWS 고가용성 설계
- 다중 AZ에 ALB + Auto Scaling Group(EC2/ECS)
- RDS Multi-AZ, 읽기 복제본
- S3 + CloudFront로 정적 리소스 분리
- 보안그룹(상태 저장, 인스턴스 단위) vs NACL(상태 비저장, 서브넷 단위)
