// JobPrep AI - Vanilla JS SPA
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const view = $('#view');
const state = {
  meta: null,
  userId: Number(localStorage.getItem('userId')) || 1,
  targetId: null,
  questionId: null,
};
// 목표 선택은 사용자마다 따로 기억한다
const targetKey = () => `targetId:${state.userId}`;
state.targetId = Number(localStorage.getItem(targetKey())) || null;

// ---------- 공통 유틸 ----------
async function api(path, opt = {}) {
  const headers = { 'X-User-Id': String(state.userId) };
  if (opt.body) headers['Content-Type'] = 'application/json';
  const res = await fetch('/api' + path, {
    method: opt.method || 'GET',
    headers,
    body: opt.body ? JSON.stringify(opt.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `요청 실패 (${res.status})`);
  return data;
}
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function md(src = '') {
  const lines = esc(src).split('\n');
  let html = '', inList = false;
  for (let l of lines) {
    l = l.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`(.+?)`/g, '<code>$1</code>')
      .replace(/\[(S\d+)\]/g, '<span class="chip src">$1</span>');
    if (/^\s*[-*]\s+/.test(l)) { if (!inList) { html += '<ul>'; inList = true; } html += `<li>${l.replace(/^\s*[-*]\s+/, '')}</li>`; continue; }
    if (/^\s*\d+\.\s+/.test(l)) { if (!inList) { html += '<ul>'; inList = true; } html += `<li>${l.replace(/^\s*\d+\.\s+/, '')}</li>`; continue; }
    if (inList) { html += '</ul>'; inList = false; }
    if (/^###\s/.test(l)) html += `<h3>${l.slice(4)}</h3>`;
    else if (/^##\s/.test(l)) html += `<h2>${l.slice(3)}</h2>`;
    else if (/^#\s/.test(l)) html += `<h2>${l.slice(2)}</h2>`;
    else if (/^&gt;\s?/.test(l)) html += `<blockquote>${l.replace(/^&gt;\s?/, '')}</blockquote>`;
    else if (l.trim()) html += `<p>${l}</p>`;
  }
  if (inList) html += '</ul>';
  return `<div class="md">${html}</div>`;
}
function toast(msg, err = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast' + (err ? ' err' : '');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.add('hidden'), 3500);
}
function modal(html) { $('#modal-body').innerHTML = html; $('#modal').classList.remove('hidden'); }
function closeModal() { $('#modal').classList.add('hidden'); }
$('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal' || e.target.dataset.close !== undefined) closeModal(); });
const aiLabel = (mode) => `<span class="ai-label">AI 생성 · ${mode === 'bedrock' ? 'Bedrock' : mode === 'mock' ? 'Mock' : esc(mode || '')}</span>`;
const chips = (arr = [], cls = '') => arr.map((s) => `<span class="chip ${cls}">${esc(s)}</span>`).join('');
const pct = (x) => Math.round((x || 0) * 100);
/** 버튼 로딩 처리 */
async function busy(btn, fn) {
  const old = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = `<span class="spinner"></span> 생성 중…`;
  try { return await fn(); } catch (e) { toast(e.message, true); } finally { btn.disabled = false; btn.innerHTML = old; }
}
/** 공고 출처 표시: 원본 링크가 있으면 실제 공고, 시드는 가상(시연용) */
function sourceBadge(j) {
  if (j.source_url) return '<span class="chip ok" title="원본 링크가 있는 실제 공고">실제 공고</span>';
  if (j.source === 'seed') return '<span class="chip" title="프로토타입 시연용 가상 공고">가상</span>';
  return '<span class="chip warn" title="붙여넣기로 가져온 공고 (원본 링크 없음)">붙여넣기</span>';
}
function setTarget(id) { state.targetId = id; localStorage.setItem(targetKey(), id || ''); }

// ---------- 사용자 전환 ----------
async function loadUsers() {
  const users = await api('/users').catch(() => []);
  if (!users.some((u) => u.id === state.userId)) state.userId = users[0]?.id || 1;
  $('#user-select').innerHTML = users.map((u) =>
    `<option value="${u.id}" ${u.id === state.userId ? 'selected' : ''}>${esc(u.name)} (이력서 ${u.resumes})</option>`).join('');
  return users;
}
function switchUser(id) {
  state.userId = id;
  localStorage.setItem('userId', id);
  state.targetId = Number(localStorage.getItem(targetKey())) || null;
  state.questionId = null;
  route();
}
$('#user-select').addEventListener('change', (e) => switchUser(Number(e.target.value)));
$('#user-add').addEventListener('click', () => {
  modal(`<h3>새 사용자</h3><p class="small muted">사용자마다 서류·추천·목표·면접 기록이 따로 저장됩니다.</p>
    <div class="row"><input type="text" id="nu-name" placeholder="이름 또는 별칭 (예: 지원자B)" style="flex:1" maxlength="40" /><button id="nu-save">추가</button></div>`);
  $('#nu-save').onclick = async () => {
    try {
      const u = await api('/users', { method: 'POST', body: { name: $('#nu-name').value } });
      closeModal();
      await loadUsers();
      switchUser(u.id);
      toast(`${u.name} 사용자를 추가했습니다.`);
    } catch (e) { toast(e.message, true); }
  };
});
async function refreshStatus() {
  const s = await api('/status');
  const b = $('#ai-badge');
  const eff = s.ai.effective;
  b.className = 'badge ' + (eff === 'bedrock' ? 'bedrock' : eff === 'mock' ? 'mock' : '');
  b.textContent = `AI: ${eff === 'bedrock' ? 'Bedrock' : eff === 'mock' ? 'Mock' : 'Auto'} · ${s.ai.modelId}`;
  b.title = s.ai.lastError ? `Bedrock 오류: ${s.ai.lastError}` : `요청 모드: ${s.ai.requested}, 리전: ${s.ai.region}`;
  return s;
}
async function targetSelect() {
  const targets = await api('/targets');
  if (!targets.length) return { targets, html: '' };
  if (!targets.some((t) => t.id === state.targetId)) setTarget(targets[0].id);
  const html = `<select id="target-select">${targets.map((t) => `<option value="${t.id}" ${t.id === state.targetId ? 'selected' : ''}>${esc(t.job.company)} · ${esc(t.job.title)}</option>`).join('')}</select>`;
  return { targets, html };
}
function bindTargetSelect(rerender) {
  $('#target-select')?.addEventListener('change', (e) => { setTarget(Number(e.target.value)); rerender(); });
}
const noTarget = `<div class="card empty">아직 목표 공고가 없습니다.<br/><br/><button onclick="location.hash='#recommend'">추천 받으러 가기</button></div>`;

// ---------- 라우터 ----------
const views = {};
const titles = { dashboard: '대시보드', jobs: '채용공고', documents: '내 서류', recommend: '희망조건 · 추천', prep: '준비 패키지', daily: '데일리 코치', practice: '면접 연습', chat: 'AI 코치', users: '사용자·이력서 현황' };
// 화면 렌더는 차례로 실행한다 (사용자 전환과 화면 이동이 겹쳐도 마지막 화면이 남도록)
let routing = Promise.resolve();
function route() {
  routing = routing.then(renderRoute, renderRoute);
  return routing;
}
async function renderRoute() {
  const name = (location.hash.slice(1) || 'dashboard').split('?')[0];
  const v = views[name] ? name : 'dashboard';
  $$('#nav a').forEach((a) => a.classList.toggle('active', a.dataset.view === v));
  $('#view-title').textContent = titles[v];
  view.innerHTML = '<div class="empty"><span class="spinner"></span></div>';
  try { await views[v](); } catch (e) { view.innerHTML = `<div class="card">오류: ${esc(e.message)}</div>`; }
  refreshStatus().catch(() => {});
}
$$('#nav a').forEach((a) => a.addEventListener('click', () => { location.hash = a.dataset.view; }));
window.addEventListener('hashchange', route);

// ---------- UI-01 대시보드 ----------
views.dashboard = async () => {
  const [status, profile, pref, targets] = await Promise.all([refreshStatus(), api('/profile'), api('/preferences'), api('/targets')]);
  const t = targets.find((x) => x.id === state.targetId) || targets[0];
  let daily = null, report = null;
  if (t) {
    setTarget(t.id);
    [daily, report] = await Promise.all([api(`/targets/${t.id}/plans`).then((p) => p[0] || null), api(`/targets/${t.id}/report`)]);
  }
  view.innerHTML = `
  <div class="grid c3">
    <div class="card"><h3>📄 내 서류</h3><div class="big">${status.counts.documents}<span class="small muted"> 건</span></div>
      <div class="muted small">보유 스킬 ${profile.skills.length}개</div><div style="margin-top:8px">${chips(profile.skills.slice(0, 8))}</div>
      ${status.counts.documents ? '' : '<button style="margin-top:10px" onclick="location.hash=\'#documents\'">이력서 등록하기</button>'}</div>
    <div class="card"><h3>🎯 희망조건</h3>
      <div>${chips(pref.job_roles.length ? pref.job_roles : ['직군 미설정'])} ${chips([pref.career_level], 'warn')}</div>
      <div style="margin-top:6px">${chips(pref.locations.length ? pref.locations : ['근무지 무관'])}</div>
      <button class="secondary" style="margin-top:10px" onclick="location.hash='#recommend'">조건 수정 · 추천</button></div>
    <div class="card"><h3>📅 최근 데일리</h3>
      ${daily ? `<div class="muted small">${daily.plan_date} · 집중: <b>${esc(daily.focus)}</b> · 🔥 연속 ${daily.streak}일</div>
        <div style="margin-top:8px">과제 ${daily.tasks.filter((x) => x.done).length}/${daily.tasks.length} · 질문 ${daily.questions.filter((q) => q.attempts > 0).length}/${daily.questions.length}</div>`
        : '<div class="muted">아직 플랜이 없습니다.</div>'}
      ${t ? '<button style="margin-top:10px" onclick="location.hash=\'#daily\'">오늘의 플랜</button>' : ''}</div>
  </div>
  <div class="card"><h3>🏢 목표 공고</h3>
    ${targets.length ? targets.map((x) => `<div class="job-item row between"><div><div class="title">${esc(x.job.company)} · ${esc(x.job.title)}</div>
      <div class="muted small">${esc(x.job.location)} · ${esc(x.job.career_level)} · 마감 ${esc(x.job.deadline || '상시')} · 준비패키지 ${x.has_prep ? '✅' : '—'}</div></div>
      <div class="row"><button class="secondary" data-prep="${x.id}">준비 패키지</button><button data-daily="${x.id}">데일리</button></div></div>`).join('')
      : '<div class="muted">추천 화면에서 공고를 "목표로 선택"하세요.</div>'}
  </div>
  ${report ? `<div class="grid c2">
    <div class="card"><h3>🧩 약점 Top</h3>${report.weaknesses.filter((w) => !w.resolved).slice(0, 5).map((w) => `<span class="chip no">${esc(w.topic)} ×${w.count}</span>`).join('') || '<span class="muted">없음</span>'}</div>
    <div class="card"><h3>📈 면접 점수</h3><div class="big">${report.average ?? '-'}<span class="small muted"> 평균 (${report.total_answers}회)</span></div>
      ${report.trend.map((d) => `<div class="bar-row"><span class="lbl">${d.date.slice(5)}</span><div class="bar"><i style="width:${d.avg}%"></i></div><span class="small">${d.avg}</span></div>`).join('')}</div>
  </div>` : ''}`;
  $$('[data-prep]').forEach((b) => b.onclick = () => { setTarget(Number(b.dataset.prep)); location.hash = 'prep'; });
  $$('[data-daily]').forEach((b) => b.onclick = () => { setTarget(Number(b.dataset.daily)); location.hash = 'daily'; });
};

// ---------- UI-02 채용공고 ----------
views.jobs = async () => {
  const m = state.meta;
  view.innerHTML = `
  <div class="card"><div class="row">
    <select id="f-role"><option value="">직군 전체</option>${m.roles.map((r) => `<option>${r}</option>`).join('')}</select>
    <select id="f-career"><option value="">전형 전체</option><option>신입</option><option>경력</option></select>
    <select id="f-loc"><option value="">근무지 전체</option>${m.locations.map((r) => `<option>${r}</option>`).join('')}</select>
    <input type="text" id="f-q" placeholder="키워드 또는 자연어 (예: 판교 신입 쿠버네티스 쓰는 곳)" style="flex:1;min-width:260px" />
    <label class="chk"><input type="checkbox" id="f-sem" checked /> AI 의미검색</label>
    <button id="f-go">검색</button>
    <button class="secondary" id="import-btn">＋ 공고 가져오기 (URL·원문)</button>
  </div>
  <div class="row small" style="margin-top:8px"><label class="chk"><input type="checkbox" id="f-real" /> 실제 공고만 (원본 링크 있음)</label></div></div>
  <div id="job-list"></div>`;
  const load = async () => {
    const q = new URLSearchParams({ role: $('#f-role').value, career: $('#f-career').value, location: $('#f-loc').value, q: $('#f-q').value, semantic: $('#f-sem').checked ? '1' : '0' });
    const list = (await api('/jobs?' + q)).filter((j) => !$('#f-real').checked || j.source_url);
    $('#job-list').innerHTML = list.length ? list.map((j) => `
      <div class="job-item"><div class="row between"><div>
        <div class="title">${esc(j.company)} · ${esc(j.title)} ${sourceBadge(j)}</div>
        <div class="muted small">${esc(j.job_role)} · ${esc(j.career_level)} · ${esc(j.location)} · ${esc(j.employment_type)} · 마감 ${esc(j.deadline || (j.source_url ? '원문 확인' : '상시'))}</div>
        <div style="margin-top:6px">${chips(j.tech_stack)}</div></div>
        <div class="row">${j.semantic_score != null ? `<span class="small muted">유사도 ${j.semantic_score.toFixed(2)}</span>` : ''}
          <button class="secondary" data-detail="${j.id}">상세 · AI 요약</button></div></div></div>`).join('')
      : '<div class="card empty">조건에 맞는 공고가 없습니다.</div>';
    $$('[data-detail]').forEach((b) => b.onclick = () => jobDetail(Number(b.dataset.detail)));
  };
  $('#f-go').onclick = load;
  $('#f-real').onchange = load;
  $('#f-q').addEventListener('keydown', (e) => e.key === 'Enter' && load());
  $('#import-btn').onclick = () => {
    modal(`<h3>공고 가져오기 <span class="ai-label">AI 구조화</span></h3>
      <p class="muted small"><b>URL만</b> 넣으면 페이지를 읽어 회사·직무·요건·기술스택·서류·마감일을 추출하고 원본 링크를 함께 저장합니다.
        로그인이 필요하거나 화면을 스크립트로 그리는 사이트는 본문을 복사해 붙여넣고 URL도 함께 넣으세요.</p>
      <div class="row"><input type="url" id="imp-url" placeholder="공고 URL (예: https://...)" style="flex:1" /></div>
      <textarea id="imp-text" style="margin-top:10px" placeholder="공고 원문 붙여넣기 (URL로 읽히지 않을 때)"></textarea>
      <div class="row" style="margin-top:10px;justify-content:flex-end">
      <button class="ghost" id="imp-sample">예시 원문(가상)</button><button id="imp-go">가져오기</button></div><div id="imp-result"></div>`);
    $('#imp-sample').onclick = async () => { $('#imp-text').value = await fetch('/examples/sample_job_posting.txt').then((r) => r.text()).catch(() => ''); };
    $('#imp-go').onclick = (e) => busy(e.target, async () => {
      const j = await api('/jobs/import', { method: 'POST', body: { text: $('#imp-text').value, url: $('#imp-url').value } });
      if (j.duplicate) toast('이미 가져온 공고입니다. 기존 공고를 보여 드립니다.');
      $('#imp-result').innerHTML = `<div class="card" style="margin-top:12px"><b>${esc(j.company)} · ${esc(j.title)}</b> ${j.duplicate ? '' : aiLabel(j.mode)} ${sourceBadge(j)}
        ${j.fetch_method ? `<div class="small muted">페이지에서 본문 추출 (${esc(j.fetch_method)})</div>` : ''}
        <table style="margin-top:8px"><tr><th>직군/전형</th><td>${esc(j.job_role)} / ${esc(j.career_level)}</td></tr><tr><th>근무지</th><td>${esc(j.location)}</td></tr>
        <tr><th>자격요건</th><td>${j.requirements.map(esc).join('<br>')}</td></tr><tr><th>우대</th><td>${j.preferred.map(esc).join('<br>')}</td></tr>
        <tr><th>기술스택</th><td>${chips(j.tech_stack)}</td></tr><tr><th>제출서류</th><td>${chips(j.documents)}</td></tr><tr><th>마감</th><td>${esc(j.deadline)}</td></tr></table></div>`;
      toast('공고를 저장했습니다.');
      load();
    });
  };
  await load();
};

async function jobDetail(id) {
  const j = await api(`/jobs/${id}`);
  modal(`<h3>${esc(j.company)} · ${esc(j.title)}</h3>
    <div class="muted small">${esc(j.industry || '')} · ${esc(j.job_role)} · ${esc(j.career_level)} · ${esc(j.location)} · 마감 ${esc(j.deadline || (j.source_url ? '원문 확인' : '상시'))}</div>
    <div style="margin-top:6px">${sourceBadge(j)}
      ${j.source_url ? `<a class="src-link" href="${esc(j.source_url)}" target="_blank" rel="noopener noreferrer">원본 공고 보기 ↗</a>
        <span class="small muted">${esc(new URL(j.source_url).hostname)}${j.source_checked_at ? ` · ${esc(j.source_checked_at)} 확인 (마감됐을 수 있음)` : ''}</span>` : ''}</div>
    <div class="card" style="margin-top:12px" id="sum-box"><span class="spinner"></span> AI 요약 생성 중…</div>
    <div class="card" id="fit-box"><span class="spinner"></span></div>
    <p>${esc(j.description)}</p>
    <h4>자격요건</h4><ul>${j.requirements.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
    <h4>우대사항</h4><ul>${j.preferred.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
    <div>${chips(j.tech_stack)}</div><p class="small muted">제출서류: ${esc(j.documents.join(', '))}</p>
    <div class="row"><button id="make-target">목표로 선택 → 준비 시작</button></div>`);
  $('#make-target').onclick = (e) => selectTarget(id, e.target);
  api(`/jobs/${id}/summary`).then((s) => {
    $('#sum-box').innerHTML = `<b>AI 3줄 요약</b> ${aiLabel(s.mode)} <span class="chip">난이도 ${esc(s.difficulty)}</span>
      <ul>${s.summary.map((x) => `<li>${esc(x)}</li>`).join('')}</ul><div class="small">💡 ${esc(s.tips)}</div>`;
  }).catch((e) => { $('#sum-box').textContent = e.message; });
  api(`/jobs/${id}/fit`).then((f) => {
    $('#fit-box').innerHTML = f.hasDocuments ? `<div class="row"><b>내 적합도 ${pct(f.score)}%</b><div class="gauge"><i style="width:${pct(f.score)}%"></i></div>
      <span class="small muted">스킬 ${pct(f.skill_score)}% · 의미유사도 ${f.semantic_score}</span></div>
      <div style="margin-top:6px">${chips(f.matched.map((s) => '✔ ' + s), 'ok')}${chips(f.missing.map((s) => '✖ ' + s), 'no')}</div>`
      : '<span class="muted">이력서를 등록하면 적합도를 볼 수 있습니다.</span>';
  });
}

async function selectTarget(jobId, btn) {
  await busy(btn, async () => {
    const t = await api('/targets', { method: 'POST', body: { job_id: jobId } });
    setTarget(t.id);
    closeModal();
    toast(`${t.job.company}을(를) 목표로 설정했습니다. 준비 패키지를 생성하세요.`);
    location.hash = 'prep';
  });
}

// ---------- UI-03 내 서류 ----------
views.documents = async () => {
  const list = await api('/documents');
  view.innerHTML = `
  <div class="card"><h3>서류 등록 <span class="ai-label">AI 파싱 + RAG 인덱싱</span></h3>
    <div class="row"><select id="d-kind"><option value="resume">이력서</option><option value="portfolio">포트폴리오</option></select>
      <input type="text" id="d-title" placeholder="제목 (예: 2027 상반기 이력서)" style="flex:1" />
      <input type="file" id="d-file" accept=".md,.txt,.markdown" />
      <button class="ghost" id="d-sample">예시 이력서</button><button class="ghost" id="d-sample2">예시 포트폴리오</button></div>
    <textarea id="d-content" style="margin-top:10px;min-height:200px" placeholder="이력서 내용을 붙여넣거나 .md/.txt 파일을 선택하세요"></textarea>
    <div class="row" style="margin-top:10px"><button id="d-save">등록</button><span class="small muted">연락처·이메일은 AI 전송 전 자동 마스킹됩니다.</span></div>
  </div>
  <div id="doc-list">${list.length ? list.map(docCard).join('') : '<div class="card empty">등록된 서류가 없습니다.</div>'}</div>`;
  $('#d-file').onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    $('#d-content').value = await f.text();
    if (!$('#d-title').value) $('#d-title').value = f.name.replace(/\.\w+$/, '');
  };
  const loadSample = async (file, kind, title) => {
    $('#d-content').value = await fetch(`/examples/${file}`).then((r) => r.text());
    $('#d-kind').value = kind;
    $('#d-title').value = title;
  };
  $('#d-sample').onclick = () => loadSample('sample_resume.md', 'resume', '김지원 이력서(예시)');
  $('#d-sample2').onclick = () => loadSample('sample_portfolio.md', 'portfolio', '동네장터 포트폴리오(예시)');
  $('#d-save').onclick = (e) => busy(e.target, async () => {
    const d = await api('/documents', { method: 'POST', body: { kind: $('#d-kind').value, title: $('#d-title').value, content: $('#d-content').value } });
    toast(`등록 완료: 스킬 ${d.parsed.skills.length}개, 청크 ${d.chunks}개 인덱싱`);
    views.documents();
  });
  bindDocButtons();
};
function docCard(d) {
  const p = d.parsed || {};
  return `<div class="card"><div class="row between"><div><b>${d.kind === 'resume' ? '📄 이력서' : '🗂 포트폴리오'} · ${esc(d.title)}</b> ${aiLabel(d.mode)}
    <div class="muted small">${esc(d.created_at)} · ${d.size}자 · ${esc(p.career_level || '')} ${p.years ? `${p.years}년` : ''}</div></div>
    <div class="row">${d.kind === 'resume' ? (d.active
      ? '<span class="chip ok" title="추천·준비 패키지·면접·챗이 이 이력서를 근거로 씁니다">✔ 활성 이력서</span>'
      : `<button class="secondary" data-activate="${d.id}">활성 이력서로 사용</button>`) : ''}
    <button class="danger" data-del="${d.id}">삭제</button></div></div>
    ${p.summary ? `<p>${esc(p.summary)}</p>` : ''}
    <div><b class="small">기술 스택</b><br>${chips(p.skills || [], 'ok')}</div>
    ${(p.projects || []).length ? `<table style="margin-top:10px"><tr><th>프로젝트</th><th>기술</th><th>성과</th></tr>
      ${p.projects.map((x) => `<tr><td><b>${esc(x.name)}</b><div class="small muted">${esc(x.period || '')}</div></td><td>${chips(x.tech || [])}</td><td class="small">${(x.achievements || []).map(esc).join('<br>')}</td></tr>`).join('')}</table>` : ''}
    ${(p.certificates || []).length ? `<div class="small" style="margin-top:8px">🏅 ${p.certificates.map(esc).join(' · ')}</div>` : ''}
  </div>`;
}
function bindDocButtons() {
  $$('[data-del]').forEach((b) => b.onclick = async () => {
    if (!confirm('이 서류를 삭제할까요?')) return;
    await api(`/documents/${b.dataset.del}`, { method: 'DELETE' });
    views.documents();
  });
  $$('[data-activate]').forEach((b) => b.onclick = async () => {
    await api('/me/active-resume', { method: 'PUT', body: { resume_id: Number(b.dataset.activate) } });
    toast('활성 이력서를 바꿨습니다. 이후 추천·준비 패키지는 이 이력서로 만들어집니다.');
    views.documents();
  });
}

// ---------- 사용자·이력서 현황 ----------
views.users = async () => {
  const [users, o] = await Promise.all([loadUsers(), api('/me/overview')]);
  const resumeTitle = (id) => o.resumes.find((r) => r.id === id)?.title || (id ? `#${id}(삭제됨)` : '-');
  view.innerHTML = `
  <div class="card"><h3>전체 사용자</h3>
    <table><tr><th>사용자</th><th>이력서</th><th>포트폴리오</th><th>목표 공고</th><th></th></tr>
    ${users.map((u) => `<tr${u.id === state.userId ? ' class="sel"' : ''}><td><b>${esc(u.name)}</b> <span class="small muted">#${u.id}</span></td>
      <td>${u.resumes}</td><td>${u.portfolios}</td><td>${u.targets}</td>
      <td>${u.id === state.userId ? '<span class="chip ok">보는 중</span>' : `<button class="ghost" data-user="${u.id}">전환</button>`}</td></tr>`).join('')}</table>
  </div>
  <div class="card"><h3>${esc(o.user.name)}님의 이력서별 결과</h3>
    <p class="small muted">추천과 준비 패키지는 만들 때 쓴 이력서가 기록됩니다. 포트폴리오 ${o.portfolios.length}건은 모든 이력서에 함께 근거로 쓰입니다.</p>
    ${o.resumes.length ? o.resumes.map((r) => `
    <div class="card" style="margin:10px 0">
      <div class="row between"><b>📄 ${esc(r.title)}</b>
        ${r.active ? '<span class="chip ok">활성 이력서</span>' : `<button class="secondary" data-activate="${r.id}">활성 이력서로 사용</button>`}</div>
      <div class="small muted">${esc(r.created_at)} 등록 · ${r.size}자</div>
      <div style="margin-top:8px"><b class="small">최근 추천</b>
        ${r.recommendation ? `<span class="small muted"> ${esc(r.recommendation.created_at)} · ${r.recommendation.count}건</span>
          <div>${r.recommendation.top.map((t) => `<span class="chip">${esc(t.company)} ${pct(t.score)}%</span>`).join('')}</div>`
          : '<span class="small muted"> 아직 없음</span>'}</div>
      <div style="margin-top:8px"><b class="small">준비 패키지</b>
        ${r.prep_packages.length ? `<div>${r.prep_packages.map((p) => `<span class="chip">${esc(p.company)} · ${esc(p.created_at.slice(0, 16))}</span>`).join('')}</div>`
          : '<span class="small muted"> 아직 없음</span>'}</div>
    </div>`).join('') : '<div class="empty">등록된 이력서가 없습니다. <a href="#documents">내 서류</a>에서 등록하세요.</div>'}
  </div>
  <div class="card"><h3>목표 공고별 면접 연습</h3>
    ${o.targets.length ? `<table><tr><th>목표 공고</th><th>최근 준비 패키지 이력서</th><th>데일리</th><th>답변</th><th>평균 점수</th><th>남은 약점</th></tr>
    ${o.targets.map((t) => `<tr><td><b>${esc(t.company)}</b><div class="small muted">${esc(t.title)}</div></td>
      <td class="small">${esc(resumeTitle(t.resume_id))}</td><td>${t.plans}</td><td>${t.answers}</td>
      <td>${t.avg_score ?? '-'}</td><td>${t.open_weaknesses}</td></tr>`).join('')}</table>`
      : '<div class="empty">목표 공고가 없습니다.</div>'}
    <p class="small muted">AI 코치 대화 ${o.chat_messages}건</p>
  </div>`;
  $$('[data-user]').forEach((b) => b.onclick = () => { $('#user-select').value = b.dataset.user; switchUser(Number(b.dataset.user)); });
  bindDocButtons();
  $$('[data-activate]').forEach((b) => b.addEventListener('click', () => setTimeout(views.users, 300)));
};

// ---------- UI-04 희망조건·추천 ----------
views.recommend = async () => {
  const m = state.meta;
  const p = await api('/preferences');
  view.innerHTML = `
  <div class="card"><h3>희망조건</h3>
    <div style="margin-bottom:10px"><div class="small muted">희망 직군(복수)</div><div class="row">${m.roles.map((r) => `<label class="chk"><input type="checkbox" name="role" value="${r}" ${p.job_roles.includes(r) ? 'checked' : ''}/>${r}</label>`).join('')}</div></div>
    <div style="margin-bottom:10px"><div class="small muted">전형</div><div class="row">${m.career_levels.map((c) => `<label class="chk"><input type="radio" name="career" value="${c}" ${p.career_level === c ? 'checked' : ''}/>${c}</label>`).join('')}</div></div>
    <div style="margin-bottom:10px"><div class="small muted">근무 위치(복수, 미선택 시 전체)</div><div class="row">${m.locations.map((r) => `<label class="chk"><input type="checkbox" name="loc" value="${r}" ${p.locations.includes(r) ? 'checked' : ''}/>${r}</label>`).join('')}</div></div>
    <div class="row"><input type="text" id="p-int" placeholder="관심 기술 (쉼표 구분, 예: Kubernetes, Kafka)" value="${esc(p.interests.join(', '))}" style="flex:1" />
      <button id="p-go">저장 & 추천 받기</button></div>
  </div>
  <div id="rec-list"></div>`;
  $('#p-go').onclick = (e) => busy(e.target, async () => {
    await api('/preferences', { method: 'PUT', body: {
      job_roles: $$('input[name=role]:checked').map((x) => x.value),
      career_level: $('input[name=career]:checked')?.value || '신입',
      locations: $$('input[name=loc]:checked').map((x) => x.value),
      interests: $('#p-int').value.split(',').map((s) => s.trim()).filter(Boolean),
    } });
    const r = await api('/recommendations', { method: 'POST', body: {} });
    renderRecs(r);
  });
  const last = await api('/recommendations/latest');
  if (last?.items?.length) renderRecs(last);
};
function renderRecs(r) {
  $('#rec-list').innerHTML = `
    <div class="row between" style="margin:6px 0 10px"><div class="muted small">${r.previous ? `최근 추천 결과 (${esc(r.created_at)}) · 상위 ${r.filtered}건` : `전체 ${r.total_jobs}건 → 조건 일치 ${r.filtered}건`} · 점수 = 스킬매칭 55% + 의미유사도 45% ${aiLabel(r.mode)}</div></div>
    ${r.notice ? `<div class="card small" style="background:#fffbeb">${esc(r.notice)}</div>` : ''}
    ${r.items.length ? r.items.map((it) => `
      <div class="job-item"><div class="row between"><div>
        <div class="title">#${it.rank} ${esc(it.job.company)} · ${esc(it.job.title)}</div>
        <div class="muted small">${esc(it.job.location)} · ${esc(it.job.career_level)} · ${esc(it.job.employment_type)} · 마감 ${esc(it.job.deadline || '상시')}</div></div>
        <div class="row"><b>${pct(it.score)}%</b><div class="gauge"><i style="width:${pct(it.score)}%"></i></div></div></div>
        <div style="margin:8px 0">${chips(it.matched.map((s) => '✔ ' + s), 'ok')}${chips(it.missing.map((s) => '✖ ' + s), 'no')}${chips(it.preferred_matched.map((s) => '★ ' + s), 'warn')}</div>
        ${it.reason ? `<div class="small">🤖 ${esc(it.reason)}</div>` : ''}
        <div class="row" style="justify-content:flex-end;margin-top:8px"><button class="ghost" data-detail="${it.job.id}">상세</button><button data-pick="${it.job.id}">목표로 선택 →</button></div>
      </div>`).join('') : '<div class="card empty">조건에 맞는 공고가 없습니다. 근무지나 직군 조건을 넓혀 보세요.</div>'}`;
  $$('[data-detail]').forEach((b) => b.onclick = () => jobDetail(Number(b.dataset.detail)));
  $$('[data-pick]').forEach((b) => b.onclick = () => selectTarget(Number(b.dataset.pick), b));
}

// ---------- UI-05 준비 패키지 ----------
views.prep = async () => {
  const { html } = await targetSelect();
  if (!html) { view.innerHTML = noTarget; return; }
  const prep = await api(`/targets/${state.targetId}/prep`);
  view.innerHTML = `<div class="card row between"><div class="row"><b>목표</b>${html}</div>
    <button id="prep-go">${prep ? '패키지 재생성' : '준비 패키지 생성'}</button></div><div id="prep-body"></div>`;
  bindTargetSelect(views.prep);
  $('#prep-go').onclick = (e) => busy(e.target, async () => { renderPrep(await api(`/targets/${state.targetId}/prep`, { method: 'POST' })); toast('준비 패키지를 생성했습니다.'); });
  if (prep) renderPrep(prep);
  else $('#prep-body').innerHTML = '<div class="card empty">버튼을 눌러 서류 체크리스트 · 기술 갭 · 학습 로드맵 · 이력서 수정안 · 자기소개서 초안을 생성하세요.<br><span class="small">등록한 이력서/포트폴리오와 지식베이스를 RAG로 검색해 근거로 사용합니다.</span></div>';
};
function renderPrep(p) {
  const srcChip = (id) => { const s = p.sources?.find((x) => x.id === id); return s ? `<span class="chip src" title="${esc(s.preview)}">${id} ${esc(s.label)}</span>` : ''; };
  const tabs = {
    docs: ['서류 체크리스트', `<table><tr><th style="width:30px"></th><th>서류</th><th>구분</th><th>맞춤 팁</th></tr>${p.documents.map((d) => `<tr><td><input type="checkbox"/></td><td><b>${esc(d.name)}</b></td><td>${d.required ? '<span class="chip no">필수</span>' : '<span class="chip">권장</span>'}</td><td>${esc(d.tips)}</td></tr>`).join('')}</table>`],
    gap: ['기술 갭 · 로드맵', `<h4>기술 갭 분석</h4><table><tr><th>기술</th><th>상태</th><th>우선순위</th><th>근거</th></tr>${p.skill_gap.map((g) => `<tr><td><b>${esc(g.skill)}</b></td><td><span class="chip ${g.status === '보유' ? 'ok' : g.status === '부족' ? 'no' : g.status === '참고' ? '' : 'warn'}">${esc(g.status)}</span></td><td>${esc(g.priority)}</td><td class="small">${esc(g.reason)}</td></tr>`).join('')}</table>
      <h4 style="margin-top:18px">학습 로드맵</h4><div class="grid c2">${(p.roadmap || []).map((w) => `<div class="card"><b>${w.week}주차 · ${esc(w.theme)}</b><ul>${w.tasks.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></div>`).join('')}</div>`],
    resume: ['이력서 수정안', (p.resume_revisions || []).length ? p.resume_revisions.map((r) => `<div class="card"><div class="small muted">${esc(r.section)} ${srcChip(r.source)}</div>
      <div style="margin:6px 0"><span class="chip">원문</span> ${esc(r.original)}</div><div><span class="chip ok">수정</span> <b>${esc(r.revised)}</b></div><div class="small muted" style="margin-top:6px">💡 ${esc(r.reason)}</div></div>`).join('') : '<div class="empty">이력서를 등록하면 수정안을 받을 수 있습니다.</div>'],
    cover: ['자기소개서 초안', `<div class="row" style="justify-content:flex-end"><button class="ghost" id="copy-cl">복사</button></div>${md(p.cover_letter)}`],
    src: ['근거 출처(RAG)', `<table><tr><th>ID</th><th>출처</th><th>유사도</th><th>내용</th></tr>${(p.sources || []).map((s) => `<tr><td>${s.id}${p.used_sources?.includes(s.id) ? ' ✅' : ''}</td><td>${esc(s.label)}</td><td>${s.score}</td><td class="small">${esc(s.preview)}…</td></tr>`).join('')}</table>`],
  };
  $('#prep-body').innerHTML = `<div class="card"><div class="row between"><div class="muted small">${esc(p.created_at)} 생성 ${aiLabel(p.mode)}
      ${p.resume_title ? ` · 📄 <b>${esc(p.resume_title)}</b> 기준` : ''}</div>
    <div class="small">규칙 기반 스킬 매칭 ${pct(p.gap_rule?.skill_score)}%</div></div>
    <div class="tabs">${Object.entries(tabs).map(([k, [t]], i) => `<button data-tab="${k}" class="${i ? '' : 'active'}">${t}</button>`).join('')}</div>
    ${Object.entries(tabs).map(([k, [, h]], i) => `<div data-pane="${k}" class="${i ? 'hidden' : ''}">${h}</div>`).join('')}</div>
    <div class="row" style="justify-content:flex-end"><button onclick="location.hash='#daily'">데일리 코치 시작 →</button></div>`;
  $$('[data-tab]').forEach((b) => b.onclick = () => {
    $$('[data-tab]').forEach((x) => x.classList.toggle('active', x === b));
    $$('[data-pane]').forEach((x) => x.classList.toggle('hidden', x.dataset.pane !== b.dataset.tab));
  });
  // #prep?tab=gap 처럼 특정 탭을 바로 열 수 있다 (공유·캡처용)
  const want = new URLSearchParams(location.hash.split('?')[1] || '').get('tab');
  if (want) $(`[data-tab="${want}"]`)?.click();
  $('#copy-cl')?.addEventListener('click', () => navigator.clipboard.writeText(p.cover_letter).then(() => toast('복사했습니다.')));
}

// ---------- UI-06 데일리 ----------
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
views.daily = async () => {
  const { html } = await targetSelect();
  if (!html) { view.innerHTML = noTarget; return; }
  const date = state.dailyDate || todayStr();
  view.innerHTML = `<div class="card row between"><div class="row"><b>목표</b>${html}<input type="date" id="d-date" value="${date}" /></div>
    <span class="small muted">날짜마다 1개의 플랜이 생성됩니다 (약점·로드맵 반영)</span></div><div id="daily-body"><div class="empty"><span class="spinner"></span> 오늘의 플랜 준비 중…</div></div>`;
  bindTargetSelect(views.daily);
  $('#d-date').onchange = (e) => { state.dailyDate = e.target.value; views.daily(); };
  const plan = await api(`/targets/${state.targetId}/daily?date=${date}`);
  renderDaily(plan);
};
function renderDaily(plan) {
  const done = plan.tasks.filter((t) => t.done).length;
  $('#daily-body').innerHTML = `
  <div class="grid c2">
    <div class="card"><div class="row between"><h3>✅ 오늘의 과제 (${done}/${plan.tasks.length})</h3><span>🔥 연속 ${plan.streak}일</span></div>
      <div class="muted small">집중 기술: <b>${esc(plan.focus)}</b> ${aiLabel(plan.mode)}</div>
      ${plan.tasks.map((t) => `<div class="task ${t.done ? 'done' : ''}"><input type="checkbox" data-task="${t.id}" ${t.done ? 'checked' : ''}/>
        <div><div class="t-title"><span class="chip">${esc(t.type)}</span> <b>${esc(t.title)}</b> <span class="small muted">${t.minutes}분</span></div><div class="small muted">${esc(t.detail)}</div></div></div>`).join('')}</div>
    <div class="card"><h3>🎤 오늘의 면접 질문</h3>
      ${plan.questions.map((q) => `<div class="q-item"><div><span class="chip ${q.category === '약점' ? 'no' : ''}">${esc(q.category)}</span> ${esc(q.question)}
        <div class="small muted">${esc(q.intent || '')}${q.attempts ? ` · ${q.attempts}회 연습, 최고 ${q.best_score}점` : ''}</div></div>
        <button class="${q.attempts ? 'secondary' : ''}" data-q="${q.id}">${q.attempts ? '다시' : '연습'}</button></div>`).join('')}</div>
  </div>`;
  $$('[data-task]').forEach((c) => c.onchange = async () => renderDaily(await api(`/plans/${plan.id}/tasks/${c.dataset.task}`, { method: 'PATCH', body: { done: c.checked } })));
  $$('[data-q]').forEach((b) => b.onclick = () => { state.questionId = Number(b.dataset.q); state.questions = plan.questions; location.hash = 'practice'; });
}

// ---------- UI-07 면접 연습 ----------
views.practice = async () => {
  const { html } = await targetSelect();
  if (!html) { view.innerHTML = noTarget; return; }
  if (!state.questions || !state.questions.some((q) => q.target_id === state.targetId)) {
    const plan = await api(`/targets/${state.targetId}/daily?date=${state.dailyDate || todayStr()}`);
    state.questions = plan.questions;
  }
  const qs = state.questions;
  const q = qs.find((x) => x.id === state.questionId) || qs[0];
  state.questionId = q.id;
  view.innerHTML = `<div class="card row"><b>목표</b>${html}
      <select id="q-select" style="flex:1">${qs.map((x) => `<option value="${x.id}" ${x.id === q.id ? 'selected' : ''}>[${esc(x.category)}] ${esc(x.question)}</option>`).join('')}</select></div>
    <div class="card"><div><span class="chip">${esc(q.category)}</span> <b style="font-size:16px">Q. ${esc(q.question)}</b></div>
      <div class="small muted" style="margin:4px 0 10px">면접관 의도: ${esc(q.intent || '-')}</div>
      <textarea id="ans" placeholder="실제 면접처럼 1분(약 300자) 분량으로 답변해 보세요. STAR(상황-과제-행동-결과)와 수치를 활용하면 좋습니다."></textarea>
      <div class="row between" style="margin-top:10px"><span class="small muted" id="ans-len">0자</span><button id="ans-go">AI 피드백 받기</button></div></div>
    <div id="fb"></div>
    <div class="grid c2"><div class="card" id="report"></div><div class="card" id="supp"><h3>📚 보충 학습</h3><div class="muted small">약점 주제로 미니 강의 + 퀴즈를 생성합니다 (지식베이스 RAG).</div>
      <div class="row" style="margin-top:10px"><input type="text" id="supp-topic" placeholder="주제 (비우면 최다 약점)" style="flex:1"/><button id="supp-go">보충 학습 생성</button></div><div id="supp-body"></div></div></div>`;
  bindTargetSelect(() => { state.questions = null; views.practice(); });
  $('#q-select').onchange = (e) => { state.questionId = Number(e.target.value); views.practice(); };
  $('#ans').oninput = (e) => { $('#ans-len').textContent = `${e.target.value.length}자`; };
  $('#ans-go').onclick = (e) => busy(e.target, async () => {
    const fb = await api(`/questions/${q.id}/answers`, { method: 'POST', body: { answer: $('#ans').value } });
    renderFeedback(fb);
    q.attempts = (q.attempts || 0) + 1;
    q.best_score = Math.max(q.best_score || 0, fb.score);
    loadReport();
  });
  $('#supp-go').onclick = (e) => busy(e.target, async () => renderSupplement(await api(`/targets/${state.targetId}/supplement`, { method: 'POST', body: { topic: $('#supp-topic').value || undefined } })));
  const prev = await api(`/questions/${q.id}/answers`);
  if (prev[0]) { $('#ans').value = prev[0].answer; renderFeedback({ ...prev[0].feedback, mode: prev[0].mode, previous: true }); }
  loadReport();
};
function renderFeedback(fb) {
  const color = fb.score >= 80 ? 'var(--ok)' : fb.score >= 60 ? 'var(--warn)' : 'var(--danger)';
  $('#fb').innerHTML = `<div class="card"><div class="row" style="gap:18px;align-items:flex-start">
    <div class="score-circle" style="background:${color}">${fb.score}</div>
    <div style="flex:1"><h3>피드백 ${fb.previous ? '<span class="small muted">(이전 답변)</span>' : ''} ${aiLabel(fb.mode)}</h3>
      ${Object.entries(fb.rubric).map(([k, v]) => `<div class="bar-row"><span class="lbl">${esc(k)}</span><div class="bar"><i style="width:${v * 20}%"></i></div><span class="small">${v}/5</span></div>`).join('')}</div></div>
    <div class="grid c2" style="margin-top:12px"><div><b>👍 강점</b><ul>${(fb.strengths || []).map((s) => `<li>${esc(s)}</li>`).join('') || '<li class="muted">-</li>'}</ul></div>
      <div><b>🔧 개선점</b><ul>${(fb.improvements || []).map((s) => `<li>${esc(s)}</li>`).join('')}</ul></div></div>
    <div><b>📝 모범 답안</b>${md(fb.model_answer)}</div>
    <div><b>📚 보충 주제</b> ${(fb.supplement_topics || []).map((t) => `<button class="ghost" data-supp="${esc(t)}">${esc(t)}</button>`).join(' ') || '<span class="muted">없음</span>'}</div></div>`;
  $$('[data-supp]').forEach((b) => b.onclick = () => { $('#supp-topic').value = b.dataset.supp; $('#supp-go').click(); });
}
async function loadReport() {
  const r = await api(`/targets/${state.targetId}/report`);
  $('#report').innerHTML = `<h3>📈 연습 리포트</h3><div class="row"><div class="big">${r.average ?? '-'}</div><div class="small muted">평균 점수<br>${r.total_answers}회 답변</div></div>
    ${Object.entries(r.by_category).map(([k, v]) => `<div class="bar-row"><span class="lbl">${esc(k)}</span><div class="bar"><i style="width:${v}%"></i></div><span class="small">${v}</span></div>`).join('')}
    <div style="margin-top:10px"><b class="small">약점 (다음 플랜에 재출제)</b><br>${r.weaknesses.map((w) => `<span class="chip ${w.resolved ? 'ok' : 'no'}">${esc(w.topic)} ×${w.count}
      <a style="cursor:pointer" data-wk="${w.id}" data-res="${w.resolved ? 0 : 1}" title="${w.resolved ? '다시 열기' : '해결 표시'}">${w.resolved ? '↺' : '✓'}</a></span>`).join('') || '<span class="muted small">아직 없음</span>'}</div>`;
  $$('[data-wk]').forEach((a) => a.onclick = async () => { await api(`/weaknesses/${a.dataset.wk}`, { method: 'PATCH', body: { resolved: a.dataset.res === '1' } }); loadReport(); });
}
function renderSupplement(s) {
  $('#supp-body').innerHTML = `<div style="margin-top:12px"><b>${esc(s.topic)}</b> ${aiLabel(s.mode)} ${(s.used_sources || []).map((id) => { const x = s.sources.find((y) => y.id === id); return x ? `<span class="chip src" title="${esc(x.preview)}">${id} ${esc(x.label)}</span>` : ''; }).join('')}
    ${md(s.lesson)}<b>핵심 포인트</b><ul>${s.key_points.map((k) => `<li>${esc(k)}</li>`).join('')}</ul>
    <b>퀴즈</b>${s.quiz.map((q, qi) => `<div style="margin:8px 0"><div>${qi + 1}. ${esc(q.q)}</div>${q.choices.map((c, ci) => `<label class="quiz-opt" data-qi="${qi}" data-ci="${ci}">${esc(c)}</label>`).join('')}<div class="small muted hidden" id="exp-${qi}">💡 ${esc(q.explanation)}</div></div>`).join('')}</div>`;
  $$('.quiz-opt').forEach((o) => o.onclick = () => {
    const q = s.quiz[o.dataset.qi];
    o.classList.add(Number(o.dataset.ci) === q.answer_index ? 'correct' : 'wrong');
    $(`#exp-${o.dataset.qi}`).classList.remove('hidden');
  });
}

// ---------- UI-08 AI 코치 ----------
views.chat = async () => {
  const hist = await api('/chat');
  view.innerHTML = `<div class="chat-box" id="chat-box">${hist.length ? hist.map(msgHtml).join('') : '<div class="empty">내 이력서 · 목표 공고 · 면접 지식베이스를 근거로 답합니다.<br>예) "핀브릿지 면접에서 동시성 질문이 나오면 내 프로젝트로 어떻게 답하면 좋을까?"</div>'}</div>
    <div class="row" style="margin-top:10px"><input type="text" id="chat-in" placeholder="질문을 입력하세요" style="flex:1"/><button id="chat-go">보내기</button></div>`;
  const box = $('#chat-box');
  box.scrollTop = box.scrollHeight;
  const send = (btn) => busy(btn, async () => {
    const msg = $('#chat-in').value.trim();
    if (!msg) return;
    if (!hist.length) box.innerHTML = '';
    box.insertAdjacentHTML('beforeend', msgHtml({ role: 'user', content: msg }));
    $('#chat-in').value = '';
    const r = await api('/chat', { method: 'POST', body: { message: msg } });
    hist.push(1);
    box.insertAdjacentHTML('beforeend', msgHtml({ role: 'assistant', content: r.answer, sources: r.sources, mode: r.mode }));
    box.scrollTop = box.scrollHeight;
  });
  $('#chat-go').onclick = (e) => send(e.target);
  $('#chat-in').addEventListener('keydown', (e) => e.key === 'Enter' && send($('#chat-go')));
};
function msgHtml(m) {
  return `<div class="msg ${m.role}">${m.role === 'user' ? esc(m.content) : md(m.content)}
    ${(m.sources || []).length ? `<div>${m.sources.map((s) => `<span class="chip src" title="${esc(s.preview)}">${s.id} ${esc(s.label)}</span>`).join('')}</div>` : ''}</div>`;
}

// ---------- 시작 ----------
(async () => {
  state.meta = await api('/meta');
  await loadUsers();
  localStorage.setItem('userId', state.userId);
  route();
})();
