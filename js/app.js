import { esc, safeUrl, getJson, draft, download, ymd, dateLabel, isBusinessDay, nextBusinessDay, kakaoText, byCategory, titleOf } from './lib.js';

const STEPS = [['setup', '① 그룹 설정'], ['sources', '② 출처 협의'], ['cost', '③ 비용 계산'], ['test', '④ 테스트'], ['active', '⑤ 확정']];
const view = document.getElementById('view');
const state = { config: null, sources: [], holidays: [], dates: [], daily: new Map(), month: new Date(), admin: false, versions: {}, dirty: new Set(), saved: '' };

const byId = (list, id) => list.find((x) => x.id === id);
const sourceName = (id) => byId(state.sources, id)?.name ?? id;

function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { el.hidden = true; }, 2200);
}

async function loadDaily(date) {
  if (!state.daily.has(date)) state.daily.set(date, await getJson(`data/daily/${date}.json`));
  return state.daily.get(date);
}

const sampleNotice = (day) => (day?.sample ? '<div class="card notice">화면 확인용 <b>예시 데이터</b>입니다. 실제 기사가 아닙니다.</div>' : '');

function itemCard(it) {
  const kind = byId(state.config.kinds, it.kind);
  const topics = it.topics.map((t) => `<span class="badge">${esc(byId(state.config.topics, t)?.name ?? t)}</span>`).join('');
  return `<article class="card">
    <div class="row muted"><span class="badge">${esc(kind?.icon)} ${esc(kind?.name ?? it.kind)}</span>${topics}<span>${esc(sourceName(it.source))}</span></div>
    <a class="item-title" href="${esc(safeUrl(it.url))}" target="_blank" rel="noopener noreferrer">${esc(titleOf(it))}</a>
    <div>${esc(it.summary)}</div></article>`;
}

// ---------- 결과 열람 ----------
async function dayView(date, group, shared) {
  const day = await loadDaily(date);
  const tabs = shared ? '' : `<div class="row">${state.config.groups.filter((g) => g.status !== 'archived').map((g) =>
    `<a class="tab" href="#/today/${esc(date)}/${esc(g.id)}" ${g.id === group.id ? 'aria-current="page"' : ''}>${esc(g.icon)} ${esc(g.name)}</a>`).join('')}</div>`;
  const items = day.items.filter((it) => it.groups.includes(group.id));
  view.innerHTML = `<h1>${shared ? `${esc(group.icon)} ${esc(group.name)} · ` : ''}${dateLabel(date)} 자료 ${items.length}건</h1>
    ${sampleNotice(day)}${tabs}
    <p><a class="btn btn-primary" href="#/g/${esc(group.key)}/copy/${esc(date)}">카톡용 전체 복사</a></p>
    ${group.showCategories === false
    ? items.map(itemCard).join('')
    : byCategory(state.config.categories, items).map((c) => `<h2>${esc(c.name)} ${c.items.length}건</h2>${c.items.map(itemCard).join('')}`).join('')}
    ${items.length ? '' : '<div class="card">이 날짜에는 결과가 없습니다.</div>'}`;
}

async function copyView(group, date) {
  const day = await loadDaily(date);
  const items = byCategory(state.config.categories, day.items.filter((it) => it.groups.includes(group.id))).flatMap((c) => c.items);
  const others = state.config.groups.filter((g) => g.status !== 'archived');
  const next = others[(others.findIndex((g) => g.id === group.id) + 1) % others.length];
  view.innerHTML = `<h1>${esc(group.icon)} ${esc(group.name)} 전체 복사</h1>${sampleNotice(day)}
    <button class="btn btn-primary btn-big" id="copyBtn" type="button">전체 복사</button>
    <p class="muted">복사가 안 되면 아래 글상자를 길게 눌러 전체 선택 후 복사하세요.</p>
    <textarea id="copyText" readonly aria-label="복사할 글"></textarea>
    <div class="card field"><b>보낼 항목</b>${items.map((it, i) => `<div><label class="check"><input type="checkbox" data-i="${i}" checked> ${esc(titleOf(it))}</label></div>`).join('') || '<div>결과가 없습니다.</div>'}</div>
    <p><a href="#/g/${esc(next.key)}/copy/${esc(date)}">다음 그룹: ${esc(next.name)} →</a></p>`;
  const area = view.querySelector('#copyText');
  const refresh = () => {
    const picked = [...view.querySelectorAll('input[data-i]')].filter((c) => c.checked).map((c) => items[c.dataset.i]);
    area.value = picked.length ? kakaoText(group, date, picked, state.config.categories) : '';
  };
  refresh();
  view.querySelectorAll('input[data-i]').forEach((c) => c.addEventListener('change', refresh));
  view.querySelector('#copyBtn').addEventListener('click', async () => {
    if (!area.value) return toast('보낼 항목을 선택하세요');
    try { await navigator.clipboard.writeText(area.value); toast('복사했습니다. 카톡에 붙여넣으세요'); }
    catch { area.select(); toast(document.execCommand('copy') ? '복사했습니다' : '글상자를 길게 눌러 복사하세요'); }
  });
}

async function archiveView() {
  const days = await Promise.all(state.dates.map(loadDaily));
  view.innerHTML = `<h1>지난 결과</h1><input id="q" type="search" placeholder="제목 검색" aria-label="제목 검색"><div id="list" class="field"></div>`;
  const draw = (q) => {
    view.querySelector('#list').innerHTML = days.map((day) => {
      const hit = day.items.filter((it) => it.title.toLowerCase().includes(q.toLowerCase()));
      if (!hit.length) return '';
      return `<h2><a href="#/today/${esc(day.date)}">${dateLabel(day.date)}</a></h2>${hit.map(itemCard).join('')}`;
    }).join('') || '<div class="card">검색 결과가 없습니다.</div>';
  };
  draw('');
  view.querySelector('#q').addEventListener('input', (e) => draw(e.target.value));
}

// ---------- 관리 ----------
// 노트북 설정 화면(scripts/admin.mjs)에서는 저장 버튼이 파일에 바로 쓴다. 공개 웹 화면의 변경은 적용되지 않는다.
function draftBar(key, file) {
  if (state.admin) {
    const changed = state.dirty.has(key);
    return `<div class="card notice savebar row between"><span role="status">${changed ? '<b>아직 저장하지 않은 변경이 있습니다.</b>' : esc(state.saved || '저장을 누르면 다음 09시 작업부터 적용되고 GitHub에도 올라갑니다.')}</span>
      <span class="row"><button class="btn btn-primary" data-act="save" type="button" ${changed ? '' : 'disabled'}>저장</button><button class="btn" data-act="reset" type="button" ${changed ? '' : 'disabled'}>변경 취소</button></span></div>`;
  }
  return `<div class="card notice row between"><span><b>여기서 바꾼 값은 09시 작업과 카톡에 적용되지 않습니다.</b> 바꾸려면 노트북에서 프로젝트 폴더의 <code>설정화면.cmd</code>를 열어 저장하세요.</span>
    <span class="row"><button class="btn" data-act="download" type="button">${file} 내려받기</button><button class="btn" data-act="reset" type="button">바꾼 값 지우기</button></span></div>`;
}
function bindDraftBar(key, file, data) {
  const on = (act, fn) => { const b = view.querySelector(`[data-act="${act}"]`); if (b) b.onclick = fn; };
  on('download', () => download(file, data()));
  on('reset', () => { if (!state.admin) draft.clear(key); state.dirty.clear(); location.reload(); });
  on('save', () => saveFile(key, data()));
}
// 바뀐 값 기억: 설정 화면은 저장 전까지 화면에만, 웹 화면은 이 브라우저에만 둔다
function keep(key, value) {
  if (state.admin) { state.dirty.add(key); state.saved = ''; }
  else if (!draft.set(key, value)) toast('이 브라우저에서는 임시 저장이 안 됩니다');
}
const saveGroups = () => keep('groups', state.config);

async function saveFile(key, data) {
  const button = view.querySelector('[data-act="save"]');
  if (button) { button.disabled = true; button.textContent = '저장 중…'; }
  try {
    const res = await fetch('api/save', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: key, version: state.versions[key], data }) });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error);
    state.versions[key] = body.version;
    state.dirty.delete(key);
    state.saved = `저장했습니다. ${body.note}`;
  } catch (e) {
    state.saved = '';
    toast(`저장하지 못했습니다: ${e.message}`);
  }
  route();
}

const checks = (name, list, picked) => list.map((x) => `<label class="check"><input type="checkbox" data-list="${name}" value="${esc(x.id)}" ${picked.includes(x.id) ? 'checked' : ''}> ${esc(x.name)}</label>`).join('');

const words = (s) => s.split(',').map((w) => w.trim()).filter(Boolean);
const kwField = (label, attr, list = []) => `<div class="field"><b>${esc(label)}</b><input class="wide" ${attr} aria-label="${esc(label)}" value="${esc(list.join(', '))}"></div>`;

function groupsView() {
  const { config } = state;
  view.innerHTML = `<h1>그룹 관리</h1>${draftBar('groups', 'groups.json')}
    ${config.groups.map((g) => {
      const at = STEPS.findIndex(([id]) => id === g.status);
      return `<section class="card" data-group="${esc(g.id)}">
        <div class="row between"><h2>${esc(g.icon)} ${esc(g.name)}</h2><span class="row"><a href="#/g/${esc(g.key)}">공유 화면</a>
          <button class="btn" data-act="archive" type="button">${g.status === 'archived' ? '보관 해제' : '보관'}</button></span></div>
        <div class="steps">${STEPS.map(([, label], i) => `<span class="step ${i === at ? 'on' : ''}">${label}</span>`).join('')}${g.status === 'archived' ? '<span class="step on">보관됨</span>' : ''}</div>
        <div class="field"><b>이름</b><input data-field="name" value="${esc(g.name)}"></div>
        <div class="field"><b>자료 종류</b><div class="row">${checks('kinds', config.kinds, g.kinds)}</div></div>
        <div class="field"><b>주제</b><div class="row">${checks('topics', config.topics, g.topics)}</div></div>
        ${kwField('제외 키워드 (AI에 보내지 않음 · 쉼표 구분 · 공개됨)', 'data-kw="exclude"', g.keywords.exclude)}
        ${kwField('제외·감점 예외 단어 (이 단어 속 제외·감점 키워드는 무시)', 'data-kw="protect"', g.keywords.protect)}
        ${(g.keywords.priority ?? []).map((t, i) => kwField(`최우선 키워드: ${t.name} (가중치 ${t.weight})`, `data-prio="${i}"`, t.words)).join('')}
        ${kwField('공통 우선 키워드 (점수 올림)', 'data-kw="include"', g.keywords.include)}
        ${config.topics.filter((t) => g.topics.includes(t.id)).map((t) => kwField(`${t.name} 우선 키워드`, `data-topic-kw="${esc(t.id)}"`, g.keywords.byTopic?.[t.id])).join('')}
        ${kwField('감점 키워드 (순위만 낮춤)', 'data-kw="demote"', g.keywords.demote)}
        <div class="field"><b>키워드와 관계없이 통과하는 출처</b><div class="row">${checks('passSources', state.sources.filter((s) => g.sources.includes(s.id)), g.passSources ?? []) || '<span class="muted">출처를 먼저 선택하세요.</span>'}</div></div>
        <div class="field"><b>이 그룹의 결과를 모두 포함할 그룹</b><div class="row">${checks('includes', config.groups.filter((x) => x.id !== g.id), g.includes ?? [])}</div></div>
        <div class="field row"><label>최소 건수 <input type="number" data-field="targetMin" min="0" max="25"value="${g.targetMin ?? ''}" placeholder="없음"></label>
          <label>최대(목표) 건수 <input type="number" data-field="target" min="5" max="25"value="${g.target}"></label>
          ${g.kinds.includes('youtube') ? `<label>유튜브 상한 <input type="number" data-field="youtubeMax" min="0" max="15" value="${g.youtubeMax ?? ''}" placeholder="없음"></label>` : ''}
          <label class="check"><input type="checkbox" data-field="kakao" ${g.kakao.enabled ? 'checked' : ''}> 카톡 알림</label></div></section>`;
    }).join('')}
    <section class="card"><h2>그룹 추가</h2><div class="row"><input id="newName" placeholder="그룹 이름" aria-label="새 그룹 이름"><button class="btn btn-primary" id="addGroup" type="button">추가</button></div></section>
    <section class="card"><h2>주제 추가</h2><div class="row"><input id="newTopic" placeholder="주제 이름" aria-label="새 주제 이름"><button class="btn" id="addTopic" type="button">추가</button></div></section>`;
  bindDraftBar('groups', 'groups.json', () => state.config);

  view.querySelectorAll('[data-group]').forEach((card) => {
    const g = byId(config.groups, card.dataset.group);
    card.addEventListener('change', (e) => {
      const el = e.target;
      if (el.dataset.list) g[el.dataset.list] = [...card.querySelectorAll(`[data-list="${el.dataset.list}"]:checked`)].map((c) => c.value);
      if (el.dataset.kw) g.keywords[el.dataset.kw] = words(el.value);
      if (el.dataset.prio) g.keywords.priority[el.dataset.prio].words = words(el.value);
      if (el.dataset.topicKw) (g.keywords.byTopic ??= {})[el.dataset.topicKw] = words(el.value);
      if (el.dataset.field === 'name') g.name = el.value.trim() || g.name;
      if (el.dataset.field === 'target') g.target = Math.min(25,Math.max(5, Number(el.value) || 10));
      if (el.dataset.field === 'targetMin') {
        if (el.value === '') delete g.targetMin;
        else g.targetMin = Math.min(g.target, Math.max(0, Math.floor(Number(el.value) || 0)));
      }
      if (el.dataset.field === 'youtubeMax') {
        // 비워 두면 상한 없음
        if (el.value === '') delete g.youtubeMax;
        else g.youtubeMax = Math.min(15, Math.max(0, Math.floor(Number(el.value) || 0)));
      }
      if (el.dataset.field === 'kakao') g.kakao.enabled = el.checked;
      // 자료 종류·주제가 바뀌면 출처 협의부터 다시
      if (el.dataset.list === 'kinds' || el.dataset.list === 'topics') g.status = 'sources';
      saveGroups();
      groupsView();
    });
    card.querySelector('[data-act="archive"]').onclick = () => { g.status = g.status === 'archived' ? 'setup' : 'archived'; saveGroups(); groupsView(); };
  });
  const rand = () => Math.random().toString(36).slice(2, 8);
  view.querySelector('#addGroup').onclick = () => {
    const name = view.querySelector('#newName').value.trim();
    if (!name) return toast('그룹 이름을 입력하세요');
    const id = `g-${rand()}`;
    config.groups.push({ id, key: `${id}-${rand()}`, name, icon: '👥', kinds: ['news'], topics: [], keywords: { include: [], exclude: [] }, target: 10, sources: [], status: 'setup', kakao: { enabled: true } });
    saveGroups(); groupsView();
  };
  view.querySelector('#addTopic').onclick = () => {
    const name = view.querySelector('#newTopic').value.trim();
    if (!name || config.topics.some((t) => t.name === name)) return toast('새 주제 이름을 입력하세요');
    config.topics.push({ id: `t-${rand()}`, name });
    saveGroups(); groupsView();
  };
}

const matching = (g) => state.sources.filter((s) => s.kinds.some((k) => g.kinds.includes(k)) && s.topics.some((t) => g.topics.includes(t)));

function sourcesView(groupId) {
  const g = byId(state.config.groups, groupId) ?? state.config.groups[0];
  const list = matching(g);
  const names = (ids, from) => ids.map((i) => byId(from, i)?.name ?? i).join('·');
  view.innerHTML = `<h1>출처 관리</h1>${draftBar('groups', 'groups.json')}
    <div class="row">${state.config.groups.map((x) => `<a class="tab" href="#/sources/${esc(x.id)}" ${x.id === g.id ? 'aria-current="page"' : ''}>${esc(x.icon)} ${esc(x.name)}</a>`).join('')}</div>
    <div class="card notice">아래는 <b>검증 전 후보</b>입니다. 수집 방식·수집 허용 여부와 하루 건수(가정값)는 ② 출처 협의에서 확인합니다.</div>
    <div class="card table-box"><table><thead><tr><th>선택</th><th>출처</th><th>유형</th><th>종류</th><th>주제</th><th>수집 방식</th><th>하루 건수</th></tr></thead><tbody>
    ${list.map((s) => `<tr><td><input type="checkbox" value="${esc(s.id)}" aria-label="${esc(s.name)} 선택" ${g.sources.includes(s.id) ? 'checked' : ''}></td><td>${esc(s.name)}</td><td>${esc(s.type)}</td>
      <td>${esc(names(s.kinds, state.config.kinds))}</td><td>${esc(names(s.topics, state.config.topics))}</td><td>${esc(s.method)}</td><td>${s.expectedPerDay}</td></tr>`).join('') || '<tr><td colspan="7">조건에 맞는 후보가 없습니다.</td></tr>'}
    </tbody></table></div>`;
  bindDraftBar('groups', 'groups.json', () => state.config);
  view.querySelectorAll('tbody input').forEach((c) => c.addEventListener('change', () => {
    g.sources = c.checked ? [...g.sources, c.value] : g.sources.filter((id) => id !== c.value);
    saveGroups();
    toast(`${g.name}: 출처 ${g.sources.length}곳 선택`);
  }));
}

function costView() {
  const groups = state.config.groups.filter((g) => g.status !== 'archived');
  const rows = groups.map((g) => {
    const raw = matching(g).filter((s) => g.sources.includes(s.id)).reduce((n, s) => n + s.expectedPerDay, 0);
    const cap = g.aiCap ?? 60;
    return { g, raw, cap, low: Math.min(cap, Math.round(raw * 0.2)), high: Math.min(cap, Math.round(raw * 0.4)) };
  });
  const union = new Set(groups.flatMap((g) => g.sources));
  const unionRaw = state.sources.filter((s) => union.has(s.id)).reduce((n, s) => n + s.expectedPerDay, 0);
  const total = (rate) => Math.min(Math.round(unionRaw * rate), rows.reduce((n, r) => n + (rate < 0.3 ? r.low : r.high), 0));
  const output = groups.reduce((n, g) => n + g.target, 0) * 60;
  const tokens = (rate, overhead) => (total(rate) * 150 + 2000 + overhead + output).toLocaleString('ko-KR');
  const verdict = (r) => (!r.raw ? '출처 미선택' : r.raw * 0.4 > r.cap ? '넓음: 키워드·출처 축소 검토' : r.raw * 0.2 < 15 ? '좁을 수 있음: 출처 추가 검토' : '적정 범위(가설)');
  view.innerHTML = `<h1>비용·테스트</h1>
    <div class="card notice">PRD 4.3의 <b>가설 계산</b>입니다. 실제 사용량은 ④ 테스트에서 측정합니다.</div>
    <div class="card table-box"><table><thead><tr><th>그룹</th><th>선택 출처 하루 건수</th><th>AI 후보(20~40%, 그룹 상한)</th><th>판정</th></tr></thead><tbody>
    ${rows.map((r) => `<tr><td>${esc(r.g.name)}</td><td>${r.raw}</td><td>${r.low}~${r.high}</td><td>${verdict(r)}</td></tr>`).join('')}</tbody></table></div>
    <div class="card"><h2>전 그룹 1회 실행 예상 토큰</h2><div>${unionRaw ? `${tokens(0.2, 15000)} ~ ${tokens(0.4, 30000)} 토큰` : '출처를 선택하면 계산합니다.'}</div></div>
    <div class="card"><h2>④ 테스트 기록</h2><div class="muted">테스트를 시작하면 일별 후보 수·선정 건수·토큰·시간이 여기에 쌓입니다. 아직 기록이 없습니다.</div></div>`;
}

function calendarView() {
  const m = state.month;
  const first = new Date(m.getFullYear(), m.getMonth(), 1);
  const count = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();
  const cells = '일월화수목금토'.split('').map((d) => `<div class="muted">${d}</div>`);
  for (let i = 0; i < first.getDay(); i++) cells.push('<div></div>');
  for (let n = 1; n <= count; n++) {
    const d = new Date(m.getFullYear(), m.getMonth(), n);
    const h = state.holidays.find((x) => x.date === ymd(d));
    const cls = h ? 'holiday off' : isBusinessDay(d, state.holidays) ? '' : 'off';
    cells.push(`<button type="button" class="day ${cls}" data-date="${ymd(d)}">${n}<br>${esc(h?.name ?? (cls ? '휴무' : '발송'))}</button>`);
  }
  view.innerHTML = `<h1>발송 달력</h1>${draftBar('holidays', 'holidays.json')}
    <div class="card">다음 발송일: <b>${dateLabel(ymd(nextBusinessDay(new Date(), state.holidays)))} 09:00</b><div class="muted">평일을 누르면 휴무일로 추가, 휴무일을 다시 누르면 삭제합니다. 설·추석·대체·임시공휴일은 아직 자동 반영되지 않습니다.</div></div>
    <div class="row between field"><button class="btn" data-move="-1" type="button">← 이전 달</button><b>${m.getFullYear()}년 ${m.getMonth() + 1}월</b><button class="btn" data-move="1" type="button">다음 달 →</button></div>
    <div class="cal field">${cells.join('')}</div>`;
  const data = () => ({ holidays: state.holidays });
  bindDraftBar('holidays', 'holidays.json', data);
  view.querySelectorAll('[data-move]').forEach((b) => { b.onclick = () => { state.month = new Date(m.getFullYear(), m.getMonth() + Number(b.dataset.move), 1); calendarView(); }; });
  view.querySelectorAll('[data-date]').forEach((b) => { b.onclick = () => {
    const date = b.dataset.date;
    const [y, mo, da] = date.split('-').map(Number);
    if (state.holidays.some((h) => h.date === date)) state.holidays = state.holidays.filter((h) => h.date !== date);
    else if (new Date(y, mo - 1, da).getDay() % 6 === 0) return toast('주말은 이미 휴무입니다');
    else state.holidays.push({ date, name: '휴무일', source: 'manual' });
    keep('holidays', data());
    calendarView();
  }; });
}

function logView() {
  view.innerHTML = '<h1>발송·실행 로그</h1><div class="card">수집·AI 선별·카톡 발송을 연결하면 단계별 성공·실패 기록이 표시됩니다.</div>';
}

// ---------- 라우터 ----------
const NAV = [['today', '오늘'], ['archive', '지난 결과'], ['groups', '그룹'], ['sources', '출처'], ['test', '비용·테스트'], ['calendar', '발송 달력'], ['log', '로그']];

async function route() {
  const [name = 'today', a, b, c] = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
  const shared = name === 'g';
  document.getElementById('nav').innerHTML = shared ? '' : NAV.map(([id, label]) => `<a class="tab" href="#/${id}" ${id === name ? 'aria-current="page"' : ''}>${label}</a>`).join('');
  const latest = state.dates[0];
  const date = (d) => (state.dates.includes(d) ? d : latest);
  try {
    if (shared) {
      const g = state.config.groups.find((x) => x.key === a);
      if (!g) view.innerHTML = '<div class="card field">없는 그룹 주소입니다.</div>';
      else if (b === 'copy') await copyView(g, date(c));
      else await dayView(date(b), g, true);
    } else if (name === 'archive') await archiveView();
    else if (name === 'groups') groupsView();
    else if (name === 'sources') sourcesView(a);
    else if (name === 'test') costView();
    else if (name === 'calendar') calendarView();
    else if (name === 'log') logView();
    else await dayView(date(a), byId(state.config.groups, b) ?? state.config.groups[0], false);
  } catch (err) {
    view.innerHTML = `<div class="card notice field">화면을 불러오지 못했습니다: ${esc(err.message)}</div>`;
  }
}

function initTheme() {
  const btn = document.getElementById('themeBtn');
  const root = document.documentElement;
  const label = () => { btn.textContent = root.dataset.theme === 'dark' ? '☀ 라이트' : '☾ 다크'; };
  btn.onclick = () => {
    root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem('theme', root.dataset.theme); } catch { /* 저장 불가 시 이번 화면만 */ }
    label();
  };
  label();
}

async function start() {
  initTheme();
  try {
    const [config, sources, holidays, index] = await Promise.all(['config/groups.json', 'config/sources.json', 'config/holidays.json', 'data/index.json'].map(getJson));
    // 설정 화면인지 확인한다 (공개 웹에는 api/state가 없다)
    const local = ['127.0.0.1', 'localhost'].includes(location.hostname) ? await getJson('api/state').catch(() => null) : null;
    state.admin = Boolean(local?.admin);
    state.versions = local?.versions ?? {};
    // 설정 화면은 브라우저의 임시 저장을 쓰지 않고 항상 파일 값을 보여 준다
    state.config = (state.admin ? null : draft.get('groups')) ?? config;
    state.sources = sources.sources;
    state.holidays = ((state.admin ? null : draft.get('holidays')) ?? holidays).holidays;
    state.dates = [...index.dates].sort().reverse();
  } catch (err) {
    view.innerHTML = `<div class="card notice field">설정을 읽지 못했습니다: ${esc(err.message)}</div>`;
    return;
  }
  window.addEventListener('hashchange', route);
  window.addEventListener('beforeunload', (e) => { if (state.dirty.size) e.preventDefault(); });
  route();
}
start();
