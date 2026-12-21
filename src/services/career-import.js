/**
 * Career Platform 연동: 공개용 이력 데이터(PublicResume) → JobPrep 서류(마크다운)
 *
 * 입력은 Career Platform의 toPublicResume()가 만든 공개 데이터만 받는다.
 * (고객사 실명·동료 이름·마진 등은 그쪽 sanitizer에서 이미 제거된 상태)
 * 여기서는 형식만 바꾸고 내용을 덧붙이지 않는다. 확장 중인 분야(roadmap)는 "실무 경험 아님"으로 분리한다.
 */

const list = (xs) => (xs || []).filter(Boolean);

export function yearsSince(dateStr, today = new Date()) {
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return 0;
  let y = today.getFullYear() - d.getFullYear();
  if (today.getMonth() < d.getMonth() || (today.getMonth() === d.getMonth() && today.getDate() < d.getDate())) y--;
  return Math.max(0, y);
}

/** 이력서(경력 요약·수치·기술·자격증·프로젝트 요약) + 포트폴리오(프로젝트 상세·성과) */
export function publicResumeToDocs(pr, today = new Date()) {
  if (!pr?.profile || !Array.isArray(pr.projects)) throw new Error('PublicResume 형식이 아닙니다 (profile, projects 필요).');
  const p = pr.profile;
  const m = pr.metrics || {};
  const years = yearsSince(p.joined_at, today);
  const { expanding_roadmap: roadmap = [], ...skillGroups } = pr.skills || {};
  const todayStr = today.toISOString().slice(0, 10);

  const resume = [
    `# ${p.name} 이력서`,
    '',
    '## 소개',
    p.summary,
    `- 지원 직무: ${list(p.role_target).join(', ')}`,
    `- 총 경력 ${years}년 (${p.company} ${p.department}, ${p.joined_at} 입사)`,
    '',
    '## 핵심 수치',
    m.total_tickets != null ? `- 총 처리 티켓 ${m.total_tickets}건, 종료 ${m.closed_tickets}건 (종료율 ${m.completion_rate_pct}%)` : '',
    m.unique_client_prefixes != null ? `- 담당 고객사 ${m.unique_client_prefixes}곳` : '',
    m.yearly_ticket_counts ? `- 연도별 처리: ${Object.entries(m.yearly_ticket_counts).map(([y, n]) => `${y}년 ${n}건`).join(', ')}` : '',
    m.category_breakdown?.length ? `- 업무 유형: ${m.category_breakdown.slice(0, 6).map((c) => `${c.category} ${c.pct}%`).join(', ')}` : '',
    '',
    '## 기술 스택',
    ...Object.entries(skillGroups).map(([g, items]) => `- ${g}: ${list(items).join(', ')}`),
    '',
    roadmap.length ? '## 학습 중인 분야 (실무 경험 아님)' : '',
    roadmap.length ? `- ${roadmap.join(', ')}` : '',
    '',
    '## 자격증',
    ...list(pr.certifications).map((c) =>
      `- ${c.vendor} ${c.name} (취득 ${c.issued_at}, 만료 ${c.expires_at}${c.expires_at < todayStr ? ' · 만료됨' : ''})`),
    '',
    '## 경력',
    `### ${p.company} ${p.department} (${p.joined_at} ~ 현재)`,
    ...list(pr.clients).map((c) => `- ${c.masked_name}: ${c.cloud} · ${c.tier} · ${c.role} (티켓 ${c.ticket_count}건)`),
    '',
    '## 프로젝트',
    ...pr.projects.flatMap((x) => [
      `### ${x.title} (${x.period})`,
      `- 고객사: ${x.masked_client} · 역할: ${x.role}`,
      `- 사용 기술: ${list(x.tech_stack).join(', ')}`,
      `- 성과: ${x.impact}`,
      '',
    ]),
  ].filter((l, i, a) => !(l === '' && a[i - 1] === '')).join('\n').trim() + '\n';

  const portfolio = [
    `# ${p.name} 프로젝트 포트폴리오`,
    '',
    '## 프로젝트',
    ...pr.projects.flatMap((x) => [
      `### ${x.title} (${x.period})`,
      `- 고객사: ${x.masked_client} · 역할: ${x.role}`,
      `- 사용 기술: ${list(x.tech_stack).join(', ')}`,
      ...list(x.workflow).map((w) => `- ${w}`),
      `- 성과: ${x.impact}`,
      '',
    ]),
    list(pr.business_impacts).length ? '## 비즈니스 성과' : '',
    ...list(pr.business_impacts).map((b) => `- ${b.year} ${b.masked_target}: ${b.description}`),
  ].filter((l, i, a) => !(l === '' && a[i - 1] === '')).join('\n').trim() + '\n';

  // 희망조건: 지원 직무 → JobPrep 직군, 경력 연차 → 전형, 관심 기술 = 실무 기술 상위
  const roles = /cloud|devops|sre|클라우드/i.test(list(p.role_target).join(' ')) ? ['DevOps/클라우드'] : [];
  const interests = Object.values(skillGroups).flat().slice(0, 8);
  return { resume, portfolio, years, careerLevel: years >= 1 ? '경력' : '신입', roles, interests };
}

/**
 * 면접 연습용 STAR 답변을 이력 사실만으로 조립한다 (질문과 기술이 가장 많이 겹치는 프로젝트 선택).
 * 수치·사례는 원문 문장 그대로 쓰고 새 사실을 만들지 않는다.
 */
export function starAnswerFromProjects(question, projects) {
  const q = String(question).toLowerCase();
  const scored = list(projects).map((x) => ({
    x, s: list(x.tech_stack).filter((t) => q.includes(String(t).toLowerCase().split(/[\s(]/)[0])).length,
  })).sort((a, b) => b.s - a.s);
  const x = scored[0]?.x;
  if (!x) return '';
  const steps = list(x.workflow).slice(0, 3);
  return [
    `(상황) ${x.period} ${x.masked_client}의 "${x.title}" 프로젝트에서 ${x.role}을 맡았습니다.`,
    `(과제) ${list(x.tech_stack).slice(0, 4).join(', ')} 환경에서 요구사항을 안정적으로 처리해야 했습니다.`,
    `(행동) ${steps.join(' 이어서 ')}`,
    `(결과) ${x.impact}`,
  ].join('\n');
}
