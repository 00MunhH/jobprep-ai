// Career Platform 공개 이력 → JobPrep 서류 변환 (가상 데이터)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { publicResumeToDocs, starAnswerFromProjects, yearsSince } from '../src/services/career-import.js';
import { mockParseResume } from '../src/services/documents.js';

const pr = {
  profile: { name: '홍길동', name_en: 'Gildong Hong', role_target: ['Cloud Engineer', 'SRE'], company: '가상MSP', department: '클라우드운영팀',
    joined_at: '2022-05-02', summary: '멀티클라우드 운영 엔지니어' },
  metrics: { total_tickets: 1459, closed_tickets: 1452, completion_rate_pct: 99.5, unique_client_prefixes: 40,
    yearly_ticket_counts: { 2023: 500, 2024: 959 }, category_breakdown: [{ category: '장애', count: 300, pct: 20.6 }] },
  certifications: [{ vendor: 'AWS', name: 'SAA', issued_at: '2022-08-01', expires_at: '2025-08-01' }],
  clients: [{ masked_name: '제약사 A', cloud: 'Azure', tier: 'Enterprise', ticket_count: 120, role: '운영 담당' }],
  projects: [
    { id: 'project-1', title: 'AKS 이관', period: '2024.03~2024.06', masked_client: '제약사 A', role: '구축 담당',
      tech_stack: ['Azure', 'AKS', 'Terraform'], workflow: ['Terraform으로 네트워크 구성', 'AKS 클러스터 이관'], impact: '배포 시간 50% 단축' },
    { id: 'project-2', title: '모니터링 구축', period: '2023.01~2023.03', masked_client: '유통사 B', role: '설계',
      tech_stack: ['Prometheus', 'Grafana'], workflow: ['Prometheus 수집 설계'], impact: '장애 인지 시간 10분→2분' },
  ],
  business_impacts: [{ id: 'impact-1', year: 2024, masked_target: '유통사 B', description: '월 비용 15% 절감' }],
  skills: { cloud_core: ['AWS', 'Azure', 'AKS'], expanding_roadmap: ['GCP', 'Go'] },
};

test('TC-U15 공개 이력 → 이력서·포트폴리오 마크다운 (수치 보존, 로드맵 분리)', () => {
  const d = publicResumeToDocs(pr, new Date('2026-12-20'));
  assert.equal(d.years, 4);
  assert.equal(d.careerLevel, '경력');
  assert.deepEqual(d.roles, ['DevOps/클라우드']);
  for (const s of ['1459건', '99.5%', '2022-05-02', '배포 시간 50% 단축', '장애 인지 시간 10분→2분']) assert.ok(d.resume.includes(s), s);
  assert.ok(d.resume.includes('만료됨'), '만료 자격증 표시');
  assert.match(d.resume, /학습 중인 분야 \(실무 경험 아님\)\n- GCP, Go/);
  assert.ok(!d.interests.includes('GCP'), '로드맵은 관심기술(보유)로 치지 않음');
  assert.ok(d.portfolio.includes('Terraform으로 네트워크 구성'));
  assert.ok(d.portfolio.includes('월 비용 15% 절감'));
  // JobPrep 파서가 프로젝트를 읽을 수 있는 형식
  const parsed = mockParseResume(d.portfolio);
  assert.equal(parsed.projects.length, 2);
  assert.ok(parsed.skills.includes('Kubernetes'), 'AKS → Kubernetes 별칭');
  assert.throws(() => publicResumeToDocs({}), /PublicResume/);
});

test('TC-U16 STAR 답변은 질문과 기술이 겹치는 프로젝트의 사실만 사용', () => {
  const a = starAnswerFromProjects('Prometheus와 Grafana로 모니터링을 구축한 경험은?', pr.projects);
  assert.match(a, /모니터링 구축/);
  assert.match(a, /장애 인지 시간 10분→2분/);
  assert.ok(!a.includes('AKS'));
  assert.equal(yearsSince('2022-05-02', new Date('2026-05-01')), 3);
});
