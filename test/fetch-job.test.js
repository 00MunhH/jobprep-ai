import test from 'node:test';
import assert from 'node:assert/strict';
import { isPrivateIp, assertPublicUrl, robotsAllows, htmlToText, extractJsonLdJob, extractPostingText, fetchPostingText } from '../src/services/fetch-job.js';
import { createContext } from '../src/server.js';
import { importJob } from '../src/services/jobs.js';

const PAGE = `<!doctype html><html><head><title>클라우드 엔지니어 채용 | 예시회사</title>
<script type="application/ld+json">{"@context":"https://schema.org","@type":"JobPosting","title":"클라우드 엔지니어 (경력 3년 이상)",
"hiringOrganization":{"@type":"Organization","name":"예시클라우드"},"validThrough":"2027-01-31T23:59:59+09:00",
"jobLocation":{"@type":"Place","address":{"addressRegion":"서울","addressLocality":"강남구"}},"employmentType":"FULL_TIME",
"description":"&lt;p&gt;[주요 업무]&lt;/p&gt;&lt;ul&gt;&lt;li&gt;AWS 인프라 설계·운영&lt;/li&gt;&lt;li&gt;Kubernetes(EKS) 클러스터 운영&lt;/li&gt;&lt;/ul&gt;&lt;p&gt;[자격 요건]&lt;/p&gt;&lt;ul&gt;&lt;li&gt;AWS 운영 경력 3년 이상&lt;/li&gt;&lt;li&gt;Terraform 등 IaC 경험&lt;/li&gt;&lt;li&gt;Linux 서버 운영 경험&lt;/li&gt;&lt;/ul&gt;&lt;p&gt;[우대 사항]&lt;/p&gt;&lt;ul&gt;&lt;li&gt;Prometheus, Grafana 모니터링 구축 경험&lt;/li&gt;&lt;/ul&gt;"}
</script></head><body><nav>메뉴 로그인</nav><main><h1>클라우드 엔지니어</h1></main></body></html>`;

const fakeFetch = (routes) => async (u) => {
  const r = routes[String(u)] ?? { status: 404, body: 'not found', type: 'text/plain' };
  return new Response(r.body, { status: r.status ?? 200, headers: { 'content-type': r.type ?? 'text/html; charset=utf-8', ...(r.headers || {}) } });
};

test('TC-U17 fetch-job: 내부망 주소 차단', async () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.0.1', '172.20.0.1', '169.254.169.254', '::1', 'fd00::1', '::ffff:127.0.0.1']) assert.equal(isPrivateIp(ip), true, ip);
  for (const ip of ['8.8.8.8', '203.0.113.10']) assert.equal(isPrivateIp(ip), false, ip);
  await assert.rejects(assertPublicUrl('http://localhost:3000/x'), /내부/);
  await assert.rejects(assertPublicUrl('http://169.254.169.254/latest/meta-data'), /내부망/);
  await assert.rejects(assertPublicUrl('file:///etc/passwd'), /http/);
  await assert.rejects(assertPublicUrl('https://evil.example/', async () => [{ address: '10.0.0.5' }]), /내부망/);
  const ok = await assertPublicUrl('https://jobs.example.com/p/1', async () => [{ address: '93.184.216.34' }]);
  assert.equal(ok.hostname, 'jobs.example.com');
});

test('TC-U18 fetch-job: robots.txt 규칙', () => {
  const robots = 'User-agent: Googlebot\nDisallow: /\n\nUser-agent: *\nDisallow: /search\nDisallow: /api/\nAllow: /api/public\n';
  assert.equal(robotsAllows(robots, '/wd/12345'), true);
  assert.equal(robotsAllows(robots, '/search?q=devops'), false);
  assert.equal(robotsAllows(robots, '/api/private'), false);
  assert.equal(robotsAllows(robots, '/api/public/1'), true);
  assert.equal(robotsAllows('', '/x'), true);
});

test('TC-U19 fetch-job: HTML·JSON-LD 본문 추출', () => {
  const t = htmlToText('<div>가&amp;나<br>다</div><script>alert(1)</script><ul><li>하나</li><li>둘</li></ul>');
  assert.match(t, /가&나\n다/);
  assert.doesNotMatch(t, /alert/);
  assert.match(t, /- 하나/);
  const ld = extractJsonLdJob(PAGE);
  assert.match(ld, /회사명: 예시클라우드/);
  assert.match(ld, /접수 마감: 2027-01-31/);
  assert.match(ld, /근무지: 서울 강남구/);
  assert.match(ld, /- Terraform 등 IaC 경험/);
  assert.equal(extractPostingText(PAGE).method, 'json-ld');
});

test('TC-U20 fetch-job: robots 차단·본문 부족 시 붙여넣기 안내', async () => {
  const base = 'https://8.8.8.8';
  await assert.rejects(fetchPostingText(`${base}/search?q=1`, { fetchImpl: fakeFetch({ [`${base}/robots.txt`]: { body: 'User-agent: *\nDisallow: /search', type: 'text/plain' } }) }), /robots/);
  await assert.rejects(fetchPostingText(`${base}/spa`, { fetchImpl: fakeFetch({ [`${base}/spa`]: { body: '<html><body><div id=root></div></body></html>' } }) }), /붙여넣/);
  await assert.rejects(fetchPostingText(`${base}/gone`, { fetchImpl: fakeFetch({}) }), /HTTP 404/);
});

test('TC-A26 POST /jobs/import: URL로 가져오기 → 원본 링크·확인일 저장, 같은 URL은 중복 생성 안 함', async () => {
  const ctx = createContext({ dbPath: ':memory:', aiMode: 'mock' });
  const url = 'https://8.8.8.8/jobs/77';
  const fetchImpl = fakeFetch({ [url]: { body: PAGE } });
  const job = await importJob(ctx, { url, fetchImpl });
  assert.equal(job.company, '예시클라우드');
  assert.equal(job.source, 'url');
  assert.equal(job.source_url, url);
  assert.match(job.source_checked_at, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(job.fetch_method, 'json-ld');
  assert.ok(job.tech_stack.includes('Terraform'));
  const again = await importJob(ctx, { url, fetchImpl: () => { throw new Error('다시 읽으면 안 됨'); } });
  assert.equal(again.duplicate, true);
  assert.equal(again.id, job.id);
  // 붙여넣기 + URL: 페이지를 읽지 않고 원본 링크만 저장
  const pasted = await importJob(ctx, { text: '회사명: 붙여넣기테크\n포지션: 백엔드 개발자 (신입)\n근무지: 서울\n[자격요건]\n- Java, Spring 경험', url: 'https://8.8.8.8/jobs/78', fetchImpl: () => { throw new Error('읽으면 안 됨'); } });
  assert.equal(pasted.source, 'import');
  assert.equal(pasted.source_url, 'https://8.8.8.8/jobs/78');
  await assert.rejects(importJob(ctx, { url: 'http://127.0.0.1:3000/' }), /내부/);
});
