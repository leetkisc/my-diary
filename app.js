'use strict';
const APP_V = '34';
const MOODS = [
  { k: 'great', n: '아주 좋음', i: '😆', c: '#ffc8d8' },
  { k: 'good', n: '좋음', i: '🙂', c: '#ffe49a' },
  { k: 'normal', n: '보통', i: '😐', c: '#bfeacb' },
  { k: 'bad', n: '별로', i: '😕', c: '#c4dcff' },
  { k: 'hard', n: '힘듦', i: '😣', c: '#dccdf5' }
];
const LEGACY = { '😄': 'great', '🙂': 'good', '😐': 'normal', '😢': 'bad', '😡': 'hard', '😴': 'normal' };
const moodOf = e => MOODS.find(m => m.k === (LEGACY[e.mood] || e.mood));
const WEATHERS = ['☀️','⛅','☁️','🌧️','❄️','💨'];
const $ = id => document.getElementById(id);
const pad2 = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const esc = s => s.replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const ls = {
  get(k, d = '') { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} }
};
function toast(t) { const e = $('toast'); e.textContent = t; e.classList.remove('hidden'); clearTimeout(toast.t); toast.t = setTimeout(() => e.classList.add('hidden'), 2200); }

/* ---------- 저장소 (IndexedDB) ---------- */
const DB = {
  db: null,
  open() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('diary', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('entries', { keyPath: 'date' });
      r.onsuccess = () => { this.db = r.result; res(); };
      r.onerror = () => rej(r.error);
    });
  },
  tx(mode) { return this.db.transaction('entries', mode).objectStore('entries'); },
  all() { return new Promise((res, rej) => { const q = this.tx('readonly').getAll(); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); },
  get(d) { return new Promise((res, rej) => { const q = this.tx('readonly').get(d); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); },
  put(e) { return new Promise((res, rej) => { const q = this.tx('readwrite').put(e); q.onsuccess = () => res(); q.onerror = () => rej(q.error); }); }
};
let cache = new Map(); // date -> entry (삭제 안 된 것만)
let anns = []; // 기념일 (같은 저장소에 kind:'ann' 으로 저장)
async function reload() {
  clearTimeout(reload.t); reload.t = setTimeout(() => typeof scheduleNative === 'function' && scheduleNative(), 1500);
  cache = new Map(); anns = []; books = { addr: [], pw: [], acct: [], memo: [] };
  for (const e of await DB.all()) {
    if (e.deleted) continue;
    if (e.kind === 'ann') anns.push(e); else if (BOOKS[e.kind]) books[e.kind].push(e); else cache.set(e.date, e);
  }
}

/* ---------- 화면 전환 ---------- */
let lastView = 'v-cal';
let lastKind = '';
/* 휴대폰 뒤로가기: 달력 말고 다른 화면이면 한 단계 뒤로(편집기는 저장 후 목록으로, 최종은 달력) */
let navSkip = 0;
function navSync(id) {
  if (id !== 'v-cal') { if (!(history.state && history.state.sub)) history.pushState({ sub: 1 }, ''); }
  else if (history.state && history.state.sub) { navSkip++; history.back(); }
}
async function goBackOne() { // 한 단계 뒤로. 더 갈 곳이 없으면(달력) false
  const open = ['annModal', 'bookModal', 'picker'].map($).find(m => m && !m.classList.contains('hidden'));
  if (open) { open.classList.add('hidden'); return true; }
  if (!$('v-edit').classList.contains('hidden')) { await flushSave(); backToList(); clearTimeout(syncTimer); Sync.run(true); return true; }
  if ($('v-cal').classList.contains('hidden')) { show('v-cal'); renderCal(); return true; }
  return false;
}
addEventListener('popstate', async () => {
  if (navSkip) { navSkip--; return; }
  const open = ['annModal', 'bookModal', 'picker'].map($).find(m => m && !m.classList.contains('hidden'));
  if (open) history.pushState({ sub: 1 }, '');
  await goBackOne();
});
/* 앱(APK)에서는 기기 뒤로가기 버튼을 직접 받아 처리 */
{
  const AP = window.Capacitor?.Plugins?.App;
  if (AP && AP.addListener) AP.addListener('backButton', async () => { if (!(await goBackOne())) AP.exitApp(); });
}
function show(id, kind = '') {
  if (id !== 'v-edit') { lastView = id; lastKind = kind; }
  document.querySelectorAll('.view').forEach(v => v.classList.toggle('hidden', v.id !== id));
  document.querySelectorAll('#tabs button, #topTabs button').forEach(b => b.classList.toggle('on', b.dataset.v === id && (id !== 'v-book' || b.dataset.k === kind)));
  $('tabs').classList.toggle('hidden', id === 'v-edit'); $('topTabs').classList.toggle('hidden', id === 'v-edit');
  window.scrollTo(0, 0);
  navSync(id);
}
document.querySelectorAll('#tabs button, #topTabs button').forEach(b => b.onclick = () => { show(b.dataset.v, b.dataset.k || ''); if (b.dataset.v === 'v-book') openBook(b.dataset.k); if (b.dataset.v === 'v-search') doSearch(); if (b.dataset.v === 'v-set') renderSettings(); if (b.dataset.v === 'v-ann') renderAnn(); if (b.dataset.v === 'v-week') renderWeek(); if (b.dataset.v === 'v-todo') renderPending(); });

/* ---------- 달력 ---------- */
let viewY, viewM, selDate = ymd(new Date());
function renderCal() {
  $('calDay').textContent = new Date().getDate();
  $('monthTitle').textContent = `${viewY}년 ${viewM + 1}월`;
  const first = new Date(viewY, viewM, 1).getDay();
  const days = new Date(viewY, viewM + 1, 0).getDate();
  const today = ymd(new Date());
  let h = '';
  for (let i = 0; i < first; i++) h += '<div class="cell empty"></div>';
  for (let d = 1; d <= days; d++) {
    const k = `${viewY}-${pad2(viewM + 1)}-${pad2(d)}`;
    const e = cache.get(k), an = annNames(k), st = todoStat(e);
    const cls = st.open ? (k < today ? ' open late' : ' open') : st.n ? ' alldone' : '';
    const badge = st.open ? `<i class="bd">${st.open}</i>` : st.n ? '<i class="bd ok">✓</i>' : '';
    const hn = holidays(viewY).get(k), dc = dayClass(k);
    h += `<button class="cell${e ? ' has' : ''}${cls}${an.length ? ' hasann' : ''}${dc ? ' ' + dc : ''}${k === today ? ' today' : ''}${k === selDate ? ' sel' : ''}" data-d="${k}">${d}${badge}${hn ? `<span class="an-n hn">${esc(holShort(hn))}</span>` : ''}${an.length ? `<span class="an-n an-i">🎉</span>` : ''}</button>`;
  }
  $('grid').innerHTML = h;
  $('legend').innerHTML = '<i style="background:#ffe9bf">미완료 할 일 있음</i><i style="background:#ffd8d2">지난 날 미완료</i><i style="background:#d9f0d6">모두 완료 ✓</i>';
  $('grid').querySelectorAll('.cell[data-d]').forEach(c => c.onclick = () => { selDate = c.dataset.d; openEditor(selDate); });
  // 오늘과 앞으로의 기록만, 가까운 날부터 최대 7개 (지난 날은 달력 칸이나 검색으로 봄)
  const list = [...cache.values()].filter(e => e.date >= today).sort((x, y) => x.date.localeCompare(y.date)).slice(0, 7);
  $('dayList').innerHTML = list.map(e => itemHtml(e, '', dayWord(e.date))).join('') || '<p class="hint">오늘 이후 기록이 없어요. 날짜를 눌러 적어 보세요.</p>';
  bindItems($('dayList'));
  if (window.fitScreen) window.fitScreen();
}
const realTodos = e => (e?.todos || []).map((t, i) => ({ t, i })).filter(x => x.t.t && x.t.t.trim());
function todoStat(e) { const l = realTodos(e); const open = l.filter(x => !x.t.d).length; return { n: l.length, open, done: l.length - open }; }
const dayWord = k => { const [y, m, d] = k.split('-').map(Number), n = Math.round((new Date(y, m - 1, d) - new Date(new Date().setHours(0, 0, 0, 0))) / 864e5); return n === 0 ? '오늘' : n === 1 ? '내일' : n === 2 ? '모레' : ''; };
function itemHtml(e, q, word) {
  const t = e.title || e.body.split('\n')[0] || (e.todos || []).map(x => x.t).find(Boolean) || '(제목 없음)';
  const mo = moodOf(e), st = todoStat(e);
  const rx = q ? new RegExp(esc(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi') : null;
  const hl = s => rx ? esc(s).replace(rx, m => `<mark>${m}</mark>`) : esc(s);
  const hit = q ? realTodos(e).find(x => (x.t.t + ' ' + (x.t.c || '')).toLowerCase().includes(q.toLowerCase())) : null;
  const prog = st.n ? `<span class="mt" style="background:${st.open ? '#ffe9bf' : '#d9f0d6'}">할 일 ${st.done}/${st.n}</span>` : '';
  const body = e.body.replace(/\n/g, ' ').slice(0, 120);
  const bd = st.open ? `<i class="ibd">${st.open}</i>` : st.n ? '<i class="ibd ok">✓</i>' : '';
  return `<div class="item" data-d="${e.date}">${bd}<small>${word ? `<b class="dw">${word}</b> ` : ''}${e.date} ${prog} ${mo ? `<span class="mt" style="background:${mo.c}">${mo.n}</span>` : ''} ${e.photos?.length ? '📷' + e.photos.length : ''}</small><b>${hl(t)}</b>${hit ? `<p>✔ ${hl(hit.t.t)}${hit.t.c ? ` · ${hl(hit.t.c)}` : ''}</p>` : ''}${body ? `<p>${hl(body)}</p>` : ''}</div>`;
}
function bindItems(root) { root.querySelectorAll('.item').forEach(i => i.onclick = () => openEditor(i.dataset.d)); }
$('prevM').onclick = () => { if (--viewM < 0) { viewM = 11; viewY--; } renderCal(); };
$('nextM').onclick = () => { if (++viewM > 11) { viewM = 0; viewY++; } renderCal(); };
$('todayBtn').onclick = () => { const n = new Date(); viewY = n.getFullYear(); viewM = n.getMonth(); selDate = ymd(n); renderCal(); openEditor(selDate); };

/* ---------- 편집기 ---------- */
let cur = null;
/* 오늘은 할 일, 다가오는 날은 일정, 지난날은 기록 */
let modeWord = '할 일 입력', alarmOn = true;
const MODES = {
  today: { label: '오늘 할 일', word: '할 일 입력', ph: '업무 기록 (회의, 통화, 진행 상황)', alarm: true },
  future: { label: '일정 · 예정 업무', word: '일정 입력', ph: '미리 적어 둘 메모', alarm: true },
  past: { label: '그날 한 일', word: '한 일 입력', ph: '업무 기록 (회의, 통화, 진행 상황)', alarm: false }
};
function applyMode(date) {
  const t = ymd(new Date());
  const m = MODES[date === t ? 'today' : date > t ? 'future' : 'past'];
  modeWord = m.word; alarmOn = m.alarm; $('todoLabel').textContent = m.label; $('body').placeholder = m.ph;
}
const blankTodo = () => ({ t: '', d: false, a: '', s: false, c: '' });
const allCats = () => [...new Set([...cache.values()].flatMap(e => (e.todos || []).map(t => t.c).filter(Boolean)))].sort();
function renderTodos() {
  $('catList').innerHTML = allCats().map(c => `<option value="${esc(c)}">`).join('');
  $('todos').innerHTML = cur.todos.map((t, i) => `<div class="todo${t.d ? ' done' : ''}" data-i="${i}">
    <div class="l1"><input type="checkbox" data-a="chk"${t.d ? ' checked' : ''}><input type="text" data-a="txt" value="${esc(t.t)}" placeholder="${modeWord}" maxlength="120"><button type="button" class="st${t.s ? ' on' : ''}" data-a="star" aria-label="중요 표시">${t.s ? '★' : '☆'}</button><button type="button" class="rm" data-a="del" aria-label="삭제">×</button></div>
    <div class="l2"><input type="text" class="cat" data-a="cat" list="catList" value="${esc(t.c || '')}" placeholder="분류" maxlength="20">${alarmOn ? `<button type="button" class="at${t.a ? ' set' : ''}" data-a="alarm">${alarmLabel(t.a)}</button>` : ''}${!t.d && t.t.trim() ? '<button type="button" class="mv" data-a="tmr">내일로</button>' : ''}</div>
  </div>`).join('');
}
$('todos').addEventListener('input', ev => {
  const r = ev.target.closest('.todo'); if (!r) return; const t = cur.todos[+r.dataset.i];
  if (ev.target.dataset.a === 'txt') t.t = ev.target.value; else if (ev.target.dataset.a === 'cat') t.c = ev.target.value.trim(); else return;
  autoSave();
});
$('todos').addEventListener('change', ev => {
  const r = ev.target.closest('.todo'); if (!r || ev.target.dataset.a !== 'chk') return;
  cur.todos[+r.dataset.i].d = ev.target.checked; renderTodos(); autoSave();
});
$('todos').addEventListener('keydown', ev => {
  if (ev.key !== 'Enter' || ev.target.dataset.a !== 'txt') return;
  ev.preventDefault(); const i = +ev.target.closest('.todo').dataset.i;
  if (i === cur.todos.length - 1 && cur.todos[i].t.trim()) addTodoRow();
});
$('todos').addEventListener('click', async ev => {
  const b = ev.target.closest('button'); if (!b) return;
  const i = +b.closest('.todo').dataset.i, a = b.dataset.a;
  if (a === 'star') { cur.todos[i].s = !cur.todos[i].s; renderTodos(); autoSave(); }
  else if (a === 'alarm') openPicker(i);
  else if (a === 'del') { cur.todos.splice(i, 1); if (!cur.todos.length) cur.todos.push(blankTodo()); renderTodos(); autoSave(); }
  else if (a === 'tmr') moveTomorrow(i);
});
function addTodoRow() {
  cur.todos.push(blankTodo()); renderTodos();
  const ins = $('todos').querySelectorAll('input[data-a=txt]'); ins[ins.length - 1].focus();
}
$('todoAdd').onclick = addTodoRow;
/* 못 끝낸 일을 다음 날로 넘기기 */
async function moveTomorrow(i) {
  const t = cur.todos[i]; if (!t.t.trim()) return;
  const [y, m, d] = cur.date.split('-').map(Number), nk = ymd(new Date(y, m - 1, d + 1));
  let n = await DB.get(nk);
  if (!n || n.deleted) n = { date: nk, title: '', body: '', mood: '', weather: '', photos: [], todos: [] };
  n.todos = (n.todos || []).filter(x => x.t && x.t.trim());
  n.todos.push({ t: t.t, d: false, a: '', s: !!t.s, c: t.c || '' }); n.updated = Date.now(); n.deleted = false;
  await DB.put(n);
  cur.todos.splice(i, 1); if (!cur.todos.length) cur.todos.push(blankTodo());
  renderTodos(); await flushSave(); toast('내일로 넘겼어요');
}
/* 자동 저장: 쓰다가 잠깐 멈추면 저장, 닫으면 바로 저장 */
let saveTimer = null, syncTimer = null;
const isEmpty = e => !e.title.trim() && !e.body.trim() && !e.photos.length && !e.mood && !e.weather && !e.todos.some(t => t.t.trim());
function autoSave() { $('saveState').textContent = '쓰는 중…'; clearTimeout(saveTimer); saveTimer = setTimeout(flushSave, 700); }
async function flushSave() {
  clearTimeout(saveTimer); saveTimer = null;
  if (!cur || $('v-edit').classList.contains('hidden')) return;
  cur.title = $('title').value.trim(); cur.body = $('body').value;
  const out = structuredClone(cur); out.todos = out.todos.filter(t => t.t.trim());
  if (isEmpty(out)) { // 전부 비우면 그날 기록을 지운 것으로 처리
    if (cache.has(cur.date)) { await DB.put({ date: cur.date, deleted: true, updated: Date.now(), title: '', body: '', photos: [], todos: [] }); await reload(); $('delBtn').classList.add('hidden'); }
    $('saveState').textContent = ''; return;
  }
  out.updated = Date.now(); out.deleted = false;
  await DB.put(out); await reload();
  $('saveState').textContent = '저장됨 ✓'; $('delBtn').classList.remove('hidden');
  clearTimeout(syncTimer); syncTimer = setTimeout(() => Sync.run(true), 4000);
}
$('title').oninput = autoSave; $('body').oninput = autoSave;
document.addEventListener('visibilitychange', () => { if (document.hidden) flushSave(); });
function renderPhotos() {
  $('photos').innerHTML = cur.photos.map((p, i) => `<div><img src="${p}"><button data-i="${i}" aria-label="사진 삭제">×</button></div>`).join('');
  $('photos').querySelectorAll('button').forEach(b => b.onclick = () => { cur.photos.splice(+b.dataset.i, 1); renderPhotos(); autoSave(); });
}
async function openEditor(date) {
  const e = await DB.get(date);
  cur = e && !e.deleted ? structuredClone(e) : { date, title: '', body: '', mood: '', weather: '', photos: [] };
  cur.todos = (cur.todos || []).map(t => ({ t: t.t || '', d: !!t.d, a: t.a || '', s: !!t.s, c: t.c || '' })).filter(t => t.t.trim());
  cur.todos.push(blankTodo());
  const [y, m, d] = date.split('-').map(Number);
  $('editDate').textContent = `${y}년 ${m}월 ${d}일 ${'일월화수목금토'[new Date(y, m - 1, d).getDay()]}요일`;
  $('editDate').className = dayClass(date); $('title').value = cur.title; $('body').value = cur.body; $('saveState').textContent = '';
  renderAnnNote(date); applyMode(date); renderTodos(); renderPhotos();
  $('delBtn').classList.toggle('hidden', !(e && !e.deleted));
  show('v-edit');
}
function backToList() { const v = lastView; show(v, lastKind); renderCal(); ({ 'v-week': renderWeek, 'v-todo': renderPending, 'v-ann': renderAnn, 'v-search': doSearch }[v] || (() => {}))(); }
$('backBtn').onclick = async () => { await flushSave(); backToList(); clearTimeout(syncTimer); Sync.run(true); };
$('delBtn').onclick = async () => {
  if (!confirm('이 날의 기록을 삭제할까요?')) return;
  clearTimeout(saveTimer); saveTimer = null;
  await DB.put({ date: cur.date, deleted: true, updated: Date.now(), title: '', body: '', photos: [] });
  await reload(); backToList(); Sync.run(true);
};
$('photoIn').onchange = async ev => {
  for (const f of ev.target.files) cur.photos.push(await shrink(f));
  ev.target.value = ''; renderPhotos(); autoSave();
};
function shrink(file, max = 1280) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      const s = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url); res(c.toDataURL('image/jpeg', 0.8));
    };
    img.onerror = rej; img.src = url;
  });
}

/* ---------- 검색 ---------- */
function doSearch() {
  const q = $('q').value.trim();
  const hay = e => (e.title + '\n' + e.body + '\n' + (e.todos || []).map(t => (t.t || '') + ' ' + (t.c || '')).join('\n')).toLowerCase();
  const list = [...cache.values()].filter(e => !q || hay(e).includes(q.toLowerCase())).sort((a, b) => b.date.localeCompare(a.date));
  $('results').innerHTML = list.map(e => itemHtml(e, q)).join('') || '<p class="hint">찾는 기록이 없어요.</p>';
  bindItems($('results'));
}
$('q').oninput = doSearch;

/* ---------- 주간 보기 · 미완료 모음 ---------- */
const DOW = '일월화수목금토';
const startOfWeek = d => new Date(d.getFullYear(), d.getMonth(), d.getDate() - d.getDay());
let weekStart = startOfWeek(new Date()), catFilter = '';
function tline(k, i, t, extra = '') {
  return `<div class="wt${t.d ? ' done' : ''}" data-d="${k}" data-i="${i}"><input type="checkbox"${t.d ? ' checked' : ''}><span class="tx">${t.s ? '<b class="sx">★</b>' : ''}${esc(t.t)}${t.c ? `<em class="cc">${esc(t.c)}</em>` : ''}${t.a ? `<em class="al">⏰ ${alarmLabel(t.a).slice(3)}</em>` : ''}</span>${extra}</div>`;
}
function renderWeek() {
  const today = ymd(new Date());
  const days = Array.from({ length: 7 }, (_, i) => new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + i));
  const a = days[0], z = days[6];
  $('weekTitle').textContent = `${a.getMonth() + 1}/${a.getDate()} ~ ${z.getMonth() + 1}/${z.getDate()}`;
  $('weekList').innerHTML = days.map(dt => {
    const k = ymd(dt), an = annNames(k), l = realTodos(cache.get(k));
    return `<div class="wday${k === today ? ' today' : ''}"><div class="wh" data-d="${k}"><b class="${dayClass(k)}">${dt.getMonth() + 1}/${dt.getDate()} (${DOW[dt.getDay()]})</b>${an.length ? `<span class="wan">🎉 ${esc(an.join(', '))}</span>` : ''}<span class="plus">＋ 적기</span></div>${l.map(x => tline(k, x.i, x.t)).join('') || '<div class="wempty">—</div>'}</div>`;
  }).join('');
}
function renderPending() {
  const today = ymd(new Date()), all = [];
  for (const e of cache.values()) for (const x of realTodos(e)) if (!x.t.d) all.push({ k: e.date, i: x.i, t: x.t });
  const cats = [...new Set(all.map(x => x.t.c).filter(Boolean))].sort(), none = all.filter(x => !x.t.c).length;
  if (catFilter && catFilter !== '__none' && !cats.includes(catFilter)) catFilter = '';
  const chips = [['', `전체 ${all.length}`], ...cats.map(c => [c, `${c} ${all.filter(x => x.t.c === c).length}`])];
  if (none && cats.length) chips.push(['__none', `미분류 ${none}`]);
  $('pendChips').innerHTML = chips.map(([v, n]) => `<span class="chip${catFilter === v ? ' on' : ''}" data-v="${esc(v)}">${esc(n)}</span>`).join('');
  const list = all.filter(x => !catFilter || (catFilter === '__none' ? !x.t.c : x.t.c === catFilter)).sort((p, q) => (q.t.s ? 1 : 0) - (p.t.s ? 1 : 0) || p.k.localeCompare(q.k));
  $('pendList').innerHTML = list.map(x => {
    const [y, m, d] = x.k.split('-').map(Number), n = Math.round((new Date(y, m - 1, d) - new Date(new Date().setHours(0, 0, 0, 0))) / 864e5);
    const when = n === 0 ? '오늘' : n < 0 ? `${-n}일 지남` : `D-${n}`;
    return tline(x.k, x.i, x.t, `<small class="dl${n < 0 ? ' late' : ''}">${m}/${d} (${DOW[new Date(y, m - 1, d).getDay()]}) · ${when}</small>`);
  }).join('') || '<p class="hint">미완료 할 일이 없어요 🎉</p>';
}
async function toggleTodo(k, i, done) {
  const e = await DB.get(k); if (!e || e.deleted || !e.todos?.[i]) return;
  e.todos[i].d = done; e.updated = Date.now(); await DB.put(e); await reload();
  clearTimeout(syncTimer); syncTimer = setTimeout(() => Sync.run(true), 4000);
}
function bindTodoLists(root, rerender) {
  root.addEventListener('change', async ev => { const r = ev.target.closest('.wt'); if (!r) return; await toggleTodo(r.dataset.d, +r.dataset.i, ev.target.checked); rerender(); });
  root.addEventListener('click', ev => { if (ev.target.matches('input')) return; const k = ev.target.closest('.wh,.wt')?.dataset.d; if (k) openEditor(k); });
}
bindTodoLists($('weekList'), renderWeek); bindTodoLists($('pendList'), renderPending);
$('wkPrev').onclick = () => { weekStart = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() - 7); renderWeek(); };
$('wkNext').onclick = () => { weekStart = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + 7); renderWeek(); };
$('wkToday').onclick = () => { weekStart = startOfWeek(new Date()); renderWeek(); };
$('pendChips').addEventListener('click', ev => { const c = ev.target.closest('.chip'); if (c) { catFilter = c.dataset.v; renderPending(); } });

/* ---------- 기념일 ---------- */
/* 음력 → 양력 변환 (브라우저 내장 음력 달력 사용) */
const LF = new Intl.DateTimeFormat('en-u-ca-chinese', { year: 'numeric', month: 'numeric', day: 'numeric', timeZone: 'UTC' });
const lunarTables = new Map();
function lunarTable(Z) {
  if (lunarTables.has(Z)) return lunarTables.get(Z);
  const t = new Map();
  for (const d = new Date(Date.UTC(Z, 0, 1)); d.getUTCFullYear() === Z; d.setUTCDate(d.getUTCDate() + 1)) {
    const p = Object.fromEntries(LF.formatToParts(d).map(x => [x.type, x.value]));
    t.set(`${p.relatedYear || p.year}|${String(p.month).replace(/^0+(?=\d)/, '')}|${+p.day}`, d.toISOString().slice(0, 10));
  }
  lunarTables.set(Z, t); return t;
}
function lunarToSolar(ly, m, d, leap) {
  const one = (mm, dd) => { const k = `${ly}|${mm}|${dd}`; return lunarTable(ly).get(k) || lunarTable(ly + 1).get(k) || null; };
  const find = mm => one(mm, d) || (d === 30 ? one(mm, 29) : null);
  return (leap && find(m + 'bis')) || find('' + m);
}
/* 해당 양력 연도 Z 안에서 기념일이 오는 양력 날짜들 */
function annSolarList(a, Z) {
  if (a.calendar === 'lunar' && a.lunar) {
    const L = a.lunar, out = [];
    for (const ly of a.repeat ? [Z - 1, Z] : [L.y]) {
      if (ly < L.y) continue;
      const s = lunarToSolar(ly, L.m, L.d, L.leap);
      if (s && s.startsWith(String(Z))) out.push(s);
    }
    return out;
  }
  if (a.repeat) return Z >= +a.ymd.slice(0, 4) ? [`${Z}-${a.ymd.slice(5)}`] : [];
  return a.ymd.startsWith(String(Z)) ? [a.ymd] : [];
}
const annHit = (a, k) => annSolarList(a, +k.slice(0, 4)).includes(k);
function annOn(k) { return anns.some(a => annHit(a, k)); }
function annNames(k) { return anns.filter(a => annHit(a, k)).map(a => a.name); }
function annInfo(a) {
  const t0 = new Date(); t0.setHours(0, 0, 0, 0);
  const t0s = ymd(t0), Y = t0.getFullYear();
  let solar = a.ymd, years = 0;
  const lun = a.calendar === 'lunar' && a.lunar;
  if (a.repeat && lun) {
    let best = null, bestY = lun.y;
    for (const ly of [Y - 1, Y, Y + 1]) {
      if (ly < lun.y) continue;
      const s = lunarToSolar(ly, lun.m, lun.d, lun.leap);
      if (s && s >= t0s && (!best || s < best)) { best = s; bestY = ly; }
    }
    solar = best || a.ymd; years = bestY - lun.y;
  } else if (a.repeat) {
    const best = [Y, Y + 1].flatMap(z => annSolarList(a, z)).filter(s => s >= t0s).sort()[0];
    solar = best || a.ymd; years = +solar.slice(0, 4) - +a.ymd.slice(0, 4);
  } else if (lun) solar = lunarToSolar(lun.y, lun.m, lun.d, lun.leap) || a.ymd;
  const [y, m, d] = solar.split('-').map(Number);
  return { days: Math.round((new Date(y, m - 1, d) - t0) / 864e5), years, solar };
}
/* 일기 화면의 그날 기념일 안내 */
function annDetail(a, k) {
  const Z = +k.slice(0, 4), L = a.calendar === 'lunar' && a.lunar;
  let years = 0;
  if (a.repeat) {
    if (L) { for (const ly of [Z - 1, Z]) if (ly >= L.y && lunarToSolar(ly, L.m, L.d, L.leap) === k) years = ly - L.y; }
    else years = Z - +a.ymd.slice(0, 4);
  }
  const when = L ? ` · 음력 ${L.m}월 ${L.d}일${L.leap ? '(윤)' : ''}` : '';
  return `<div>🎉 <b>${esc(a.name)}</b>${when}${years > 0 ? ` · ${years}주년` : ''}</div>`;
}
const iera = s => { const c = s.trim().slice(-1).charCodeAt(0); return c >= 0xAC00 && c <= 0xD7A3 && (c - 0xAC00) % 28 === 0 ? '예요' : '이에요'; };
function renderAnnNote(k) {
  const [y, m, d] = k.split('-').map(Number), tmr = ymd(new Date(y, m - 1, d + 1));
  const today = anns.filter(a => annHit(a, k)).map(a => annDetail(a, k));
  const before = anns.filter(a => annHit(a, tmr)).map(a => `<div>🎉 내일은 <b>${esc(a.name)}</b>${iera(a.name)}</div>`);
  $('annNote').innerHTML = today.concat(before).join('');
  $('annNote').classList.toggle('hidden', !today.length && !before.length);
}
function renderAnn() {
  const list = anns.map(a => ({ a, ...annInfo(a) })).sort((x, y) => (x.days < 0) - (y.days < 0) || (x.days >= 0 ? x.days - y.days : y.days - x.days));
  $('annList').innerHTML = list.map(({ a, days, years, solar }) => {
    const dd = days === 0 ? 'D-Day' : days > 0 ? `D-${days}` : `D+${-days}`;
    const L = a.calendar === 'lunar' && a.lunar, when = L ? `음력 ${L.m}월 ${L.d}일${L.leap ? '(윤)' : ''} → 양력 ${solar}` : solar;
    return `<div class="item${days < 0 ? ' pastann' : ''}" data-id="${a.date}"><span class="dd">${dd}</span><b>🎉 ${esc(a.name)}</b><small>${when}${a.repeat ? ' · 매년' : ''}${years > 0 ? ` · ${years}주년` : ''}${a.alarm ? ' · ⏰ 전날 ' + timeText(a.alarmTime || '09:00') : ''}</small></div>`;
  }).join('') || '<p class="hint">아직 기념일이 없어요. 오른쪽 위 "+ 추가"를 눌러 생일이나 기념일을 적어 보세요.</p>';
  $('annList').querySelectorAll('.item').forEach(i => i.onclick = () => openAnn(anns.find(a => a.date === i.dataset.id)));
}
let annCur = null, annTimeVal = '09:00';
const timeText = a => { const [h, m] = a.split(':').map(Number); return `${h >= 12 ? '오후' : '오전'} ${h % 12 || 12}시${m ? ` ${m}분` : ''}`; };
function showAnnTime() { $('annTime').textContent = timeText(annTimeVal); $('annTime').classList.toggle('set', $('annAlarm').checked); }
{
  const Y = new Date().getFullYear();
  $('lyY').innerHTML = Array.from({ length: 106 }, (_, i) => Y + 5 - i).map(y => `<option value="${y}">${y}</option>`).join('');
  $('lyM').innerHTML = Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}">${i + 1}</option>`).join('');
  $('lyD').innerHTML = Array.from({ length: 30 }, (_, i) => `<option value="${i + 1}">${i + 1}</option>`).join('');
}
const annIsLunar = () => document.querySelector('input[name=annCal]:checked').value === 'lunar';
function annLunarVal() { return { y: +$('lyY').value, m: +$('lyM').value, d: +$('lyD').value, leap: $('lyLeap').checked }; }
function lunarDebug(L) {
  try {
    const t = lunarTable(L.y), p = LF.formatToParts(new Date(Date.UTC(L.y, 9, 12))).map(x => x.type[0] + x.value).join(',');
    return ' [v'+APP_V+' 점검: 달력=' + LF.resolvedOptions().calendar + ' 칸수=' + t.size + ' 예=' + p + ']';
  } catch (e) { return ' [v'+APP_V+' 점검 오류: ' + e.message + ']'; }
}
function annCalMode() {
  const lu = annIsLunar();
  $('annDate').classList.toggle('hidden', lu); $('annLunar').classList.toggle('hidden', !lu); $('annConv').classList.toggle('hidden', !lu);
  if (lu) { const L = annLunarVal(), s = lunarToSolar(L.y, L.m, L.d, L.leap); $('annConv').textContent = s ? `→ 양력 ${s}` : '이 해에는 없는 날짜예요' + lunarDebug(L); }
}
document.querySelectorAll('input[name=annCal],#lyY,#lyM,#lyD,#lyLeap').forEach(x => x.onchange = annCalMode);
function openAnn(a) {
  annCur = a || null;
  $('annTitle').textContent = a ? '기념일 고치기' : '기념일 추가';
  $('annName').value = a ? a.name : ''; $('annDate').value = a ? a.ymd : ymd(new Date());
  const L = a && a.calendar === 'lunar' && a.lunar, Y = new Date().getFullYear();
  document.querySelector(`input[name=annCal][value=${L ? 'lunar' : 'solar'}]`).checked = true;
  $('lyY').value = L ? L.y : Y; $('lyM').value = L ? L.m : 1; $('lyD').value = L ? L.d : 1; $('lyLeap').checked = L ? !!L.leap : false;
  annCalMode();
  $('annRepeat').checked = a ? !!a.repeat : true; $('annAlarm').checked = a ? !!a.alarm : true; annTimeVal = (a && a.alarmTime) || '09:00'; showAnnTime();
  $('annDel').classList.toggle('hidden', !a); $('annModal').classList.remove('hidden');
}
$('annAdd').onclick = () => openAnn(null);
$('annAlarm').onchange = showAnnTime;
$('annTime').onclick = () => openPickerFor(annTimeVal, v => { if (v) { annTimeVal = v; $('annAlarm').checked = true; } else $('annAlarm').checked = false; showAnnTime(); });
$('annCancel').onclick = () => $('annModal').classList.add('hidden');
$('annSave').onclick = async () => {
  const name = $('annName').value.trim(), lu = annIsLunar(), L = annLunarVal();
  const d = lu ? lunarToSolar(L.y, L.m, L.d, L.leap) : $('annDate').value;
  if (!name || !d) { toast(!name ? '이름을 적어 주세요' : '날짜를 확인해 주세요'); return; }
  await DB.put({ date: annCur ? annCur.date : 'ann-' + Date.now().toString(36), kind: 'ann', name, ymd: d, calendar: lu ? 'lunar' : 'solar', lunar: lu ? L : null, repeat: $('annRepeat').checked, alarm: $('annAlarm').checked, alarmTime: annTimeVal, deleted: false, updated: Date.now() });
  $('annModal').classList.add('hidden'); await reload(); renderAnn(); renderCal(); Sync.run(true);
};
$('annDel').onclick = async () => {
  if (!annCur || !confirm('이 기념일을 삭제할까요?')) return;
  await DB.put({ date: annCur.date, kind: 'ann', deleted: true, updated: Date.now(), name: '', ymd: '' });
  $('annModal').classList.add('hidden'); await reload(); renderAnn(); renderCal(); Sync.run(true);
};

/* ---------- 알람 시간 고르기 ---------- */
function alarmLabel(a) {
  if (!a) return '알람';
  const [h, m] = a.split(':').map(Number);
  return `알람 ${h >= 12 ? '오후' : '오전'} ${h % 12 || 12}시${m ? ` ${m}분` : ''}`;
}
$('pkH').innerHTML = Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}">${i + 1}</option>`).join('');
$('pkM').innerHTML = Array.from({ length: 60 }, (_, i) => `<option value="${i}">${pad2(i)}</option>`).join('');
let pkCb = null;
function openPicker(i) {
  openPickerFor(cur.todos[i].a, a => { cur.todos[i].a = a; renderTodos(); if (a) askNotify(); autoSave(); });
}
function openPickerFor(a, cb) {
  pkCb = cb; const now = new Date();
  const [h, m] = a ? a.split(':').map(Number) : [(now.getHours() + 1) % 24, 0];
  $('pkAp').value = h >= 12 ? 'pm' : 'am'; $('pkH').value = h % 12 || 12; $('pkM').value = m;
  $('pkOff').classList.toggle('hidden', !a);
  $('picker').classList.remove('hidden');
}
function setAlarm(a) { $('picker').classList.add('hidden'); if (pkCb) pkCb(a); }
$('pkOk').onclick = () => setAlarm(`${pad2(($('pkH').value % 12) + ($('pkAp').value === 'pm' ? 12 : 0))}:${pad2(+$('pkM').value)}`);
$('pkOff').onclick = () => setAlarm('');
$('pkCancel').onclick = () => $('picker').classList.add('hidden');

/* ---------- 알람 (앱이 열려 있는 동안) ---------- */
function askNotify() { try { if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission(); } catch {} }
function beep() {
  try {
    const A = new (window.AudioContext || window.webkitAudioContext)(), t0 = A.currentTime;
    [0, .25, .5].forEach(d => { const o = A.createOscillator(), g = A.createGain(); o.frequency.value = 880; g.gain.value = .15; o.connect(g); g.connect(A.destination); o.start(t0 + d); o.stop(t0 + d + .15); });
  } catch {}
}
function ring(date, text, time) {
  beep(); try { navigator.vibrate?.([200, 100, 200]); } catch {}
  try { if ('Notification' in window && Notification.permission === 'granted') new Notification('⏰ ' + time, { body: text }); } catch {}
  $('alarmText').textContent = `${time}  ${text}`; $('alarm').classList.remove('hidden');
  $('alarmSnooze').onclick = () => { $('alarm').classList.add('hidden'); setTimeout(() => ring(date, text, time), 10 * 60000); };
}
$('alarmOk').onclick = () => $('alarm').classList.add('hidden');
function checkAlarms() {
  if (Lock.enabled() && !$('lock').classList.contains('hidden')) return;
  const now = new Date(), today = ymd(now), e = cache.get(today);
  let fired = {}; try { fired = JSON.parse(ls.get('fired', '{}')); } catch {}
  for (const k of Object.keys(fired)) if (k.slice(0, 10) < today) delete fired[k];
  if (e) (e.todos || []).forEach((t, i) => {
    if (!t.a || t.d || !t.t.trim()) return;
    const [h, m] = t.a.split(':').map(Number), diff = now - new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m);
    const key = `${today}|${i}|${t.a}|${t.t}`;
    if (diff >= 0 && diff < 10 * 60000 && !fired[key]) { fired[key] = 1; ring(today, t.t, t.a); }
  });
  const tmr = ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
  for (const a of anns) { // 기념일 전날 정한 시각 이후 처음 한 번
    const at = a.alarmTime || '09:00', [ah, am] = at.split(':').map(Number);
    if (!a.alarm || !annHit(a, tmr) || now < new Date(now.getFullYear(), now.getMonth(), now.getDate(), ah, am)) continue;
    const key = `${today}|ann|${a.date}`;
    if (!fired[key]) { fired[key] = 1; ring(today, '🎉 내일 ' + a.name, timeText(at)); }
  }
  ls.set('fired', JSON.stringify(fired));
}
/* APK 안에서는 앱이 닫혀 있어도 울리도록 기기 알림으로 예약 */
const LN = () => window.Capacitor?.Plugins?.LocalNotifications;
async function scheduleNative() {
  const P = LN(); if (!P) return;
  try {
    if ((await P.checkPermissions()).display !== 'granted') { if ((await P.requestPermissions()).display !== 'granted') return; }
    const pend = await P.getPending(); if (pend.notifications?.length) await P.cancel({ notifications: pend.notifications });
    const now = Date.now(), list = [];
    const add = (at, title, body) => { if (at.getTime() > now && list.length < 60) list.push({ id: list.length + 1, title, body, schedule: { at, allowWhileIdle: true } }); };
    for (const e of [...cache.values()].sort((a, b) => a.date.localeCompare(b.date))) {
      for (const t of e.todos || []) {
        if (!t.a || t.d || !t.t.trim()) continue;
        const [y, m, d] = e.date.split('-').map(Number), [h, mi] = t.a.split(':').map(Number);
        add(new Date(y, m - 1, d, h, mi), '⏰ ' + t.a, t.t);
      }
    }
    for (let i = 0; i < 60; i++) {
      const n = new Date(); n.setDate(n.getDate() + i);
      const k = ymd(n);
      for (const a of anns) if (a.alarm && annHit(a, k)) { const [ah, am] = (a.alarmTime || '09:00').split(':').map(Number); add(new Date(n.getFullYear(), n.getMonth(), n.getDate() - 1, ah, am), '🎉 내일', a.name); }
    }
    list.sort((a, b) => a.schedule.at - b.schedule.at); list.forEach((x, i) => x.id = i + 1);
    if (list.length) await P.schedule({ notifications: list });
  } catch {}
}
setInterval(checkAlarms, 15000);
setInterval(scheduleNative, 10 * 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkAlarms(); });

/* ---------- 공휴일 (양력 고정 + 음력 설·추석·부처님오신날 + 대체공휴일) ---------- */
const holCache = new Map();
const HOL_TEMP = { '2025-01-27': '임시공휴일', '2025-06-03': '대통령 선거', '2026-06-03': '지방선거', '2028-04-12': '국회의원 선거' };
function holidays(Y) {
  if (holCache.has(Y)) return holCache.get(Y);
  const m = new Map(), D = (y, mo, d) => new Date(y, mo - 1, d), add = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const fromStr = s => { if (!s) return null; const [y, mo, d] = s.split('-').map(Number); return D(y, mo, d); };
  const isWk = d => d.getDay() === 0 || d.getDay() === 6;
  const singles = [[1, 1, '신정', 0], [3, 1, '3·1절', 2021], [5, 5, '어린이날', 2018], [6, 6, '현충일', 0], [8, 15, '광복절', 2021], [10, 3, '개천절', 2021], [10, 9, '한글날', 2021], [12, 25, '성탄절', 2023]];
  const list = singles.map(([mo, d, n, sub]) => ({ d: D(Y, mo, d), n, sub }));
  const buddha = fromStr(lunarToSolar(Y, 4, 8, false)); if (buddha) list.push({ d: buddha, n: '부처님오신날', sub: 2023 });
  const groups = [];
  const seol = fromStr(lunarToSolar(Y, 1, 1, false)), chu = fromStr(lunarToSolar(Y, 8, 15, false));
  if (seol) groups.push([['설날 연휴', add(seol, -1)], ['설날', seol], ['설날 연휴', add(seol, 1)]]);
  if (chu) groups.push([['추석 연휴', add(chu, -1)], ['추석', chu], ['추석 연휴', add(chu, 1)]]);
  const taken = new Set();
  groups.forEach(g => g.forEach(([n, d]) => { m.set(ymd(d), n); taken.add(ymd(d)); }));
  const dup = [];
  list.forEach(x => { const k = ymd(x.d); if (taken.has(k)) dup.push(x); else { m.set(k, x.n); taken.add(k); } });
  const nextFree = d => { let t = add(d, 1); while (isWk(t) || m.has(ymd(t))) t = add(t, 1); return t; };
  if (Y >= 2014) groups.forEach(g => { if (g.some(([, d]) => d.getDay() === 0)) { const t = nextFree(g[2][1]); m.set(ymd(t), '대체공휴일'); } });
  list.forEach(x => { if (x.sub && Y >= x.sub && (isWk(x.d) || dup.includes(x))) { const t = nextFree(x.d); m.set(ymd(t), '대체공휴일'); } });
  Object.entries(HOL_TEMP).forEach(([k, n]) => { if (k.startsWith(String(Y))) m.set(k, n); });
  holCache.set(Y, m); return m;
}
const HOL_SHORT = { '설날 연휴': '설연휴', '추석 연휴': '추석연휴', '대체공휴일': '대체휴일', '부처님오신날': '부처님날', '임시공휴일': '임시휴일', '대통령 선거': '대선', '국회의원 선거': '총선' };
const holShort = n => HOL_SHORT[n] || n;
const dayClass = (k) => { const [y, mo, d] = k.split('-').map(Number), w = new Date(y, mo - 1, d).getDay(); return holidays(y).has(k) || w === 0 ? 'red' : w === 6 ? 'blue' : ''; };

/* ---------- 주소록 · ID/PW · 계좌번호 · 기타 메모 ---------- */
const BOOKS = {
  addr: { t: '주소록', ph: '이름, 전화, 회사로 찾기', main: 'name', sub: ['phone', 'org'], copy: [['phone', '번호 복사']],
    f: [['name', '이름'], ['org', '회사 / 소속'], ['phone', '전화번호 1', 'tel'], ['phone2', '전화번호 2', 'tel'], ['phone3', '전화번호 3', 'tel'], ['addr', '주소'], ['memo', '메모', 'area']] },
  pw: { t: 'ID / PW', ph: '사이트 이름으로 찾기', main: 'site', sub: ['id'], copy: [['id', 'ID 복사'], ['pw', 'PW 복사']],
    f: [['site', '사이트 / 앱 이름'], ['id', '아이디'], ['pw', '비밀번호', 'secret'], ['memo', '메모', 'area']] },
  acct: { t: '계좌번호', ph: '은행, 예금주로 찾기', main: 'bank', sub: ['no', 'holder'], copy: [['no', '계좌번호 복사']],
    f: [['bank', '은행 / 용도'], ['no', '계좌번호'], ['holder', '예금주'], ['memo', '메모', 'area']] },
  memo: { t: '기타 메모', ph: '제목, 내용으로 찾기', main: 'title', sub: ['body'], copy: [],
    f: [['title', '제목'], ['body', '내용', 'area']] }
};
let books = { addr: [], pw: [], acct: [], memo: [] }, bookKind = 'addr', bookCur = null;
const bookVal = (it, k) => (it.d && it.d[k]) || '';
function copyText(t, label) {
  const done = () => toast(label.replace(' 복사', '') + ' 복사했어요');
  const old = () => { // 옛 방식: 임시 입력칸에 넣고 복사
    const x = document.createElement('textarea'); x.value = t; x.setAttribute('readonly', '');
    x.style.cssText = 'position:fixed;left:0;top:0;opacity:0;font-size:16px';
    document.body.appendChild(x); x.focus(); x.select(); x.setSelectionRange(0, t.length);
    let ok = false; try { ok = document.execCommand('copy'); } catch {} x.remove(); return ok;
  };
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(t).then(done, () => { if (old()) done(); else window.prompt('복사가 막혀 있어요. 아래 글자를 길게 눌러 복사하세요', t); });
  else if (old()) done(); else window.prompt('복사가 막혀 있어요. 아래 글자를 길게 눌러 복사하세요', t);
}
function renderBook() {
  const B = BOOKS[bookKind], q = $('bookQ').value.trim().toLowerCase();
  $('bookTitle').textContent = B.t; $('bookQ').placeholder = B.ph;
  let list = books[bookKind].filter(it => !q || B.f.some(([k, , ty]) => ty !== 'secret' && bookVal(it, k).toLowerCase().includes(q)));
  list = bookKind === 'memo' ? list.sort((a, b) => b.updated - a.updated) : list.sort((a, b) => bookVal(a, B.main).localeCompare(bookVal(b, B.main), 'ko'));
  $('bookList').innerHTML = list.map(it => {
    const sub = B.sub.map(k => bookVal(it, k)).filter(Boolean).join(' · ').replace(/\n/g, ' ').slice(0, 80);
    const acts = B.copy.filter(([k]) => bookVal(it, k)).map(([k, l]) => `<button type="button" class="cp" data-k="${k}" data-l="${l}">${l}</button>`).join('') +
      (B.tel && bookVal(it, B.tel) ? `<a class="cp tel" href="tel:${esc(bookVal(it, B.tel))}">📞 전화</a>` : '');
    if (bookKind === 'addr') {
      const ph = ['phone', 'phone2', 'phone3'].filter(k => bookVal(it, k)).map(k => `<div class="ln"><a class="tel" href="tel:${esc(bookVal(it, k))}">📞 ${esc(bookVal(it, k))}</a><button type="button" class="cp" data-k="${k}" data-l="번호 복사">복사</button></div>`).join('');
      const ad = bookVal(it, 'addr') ? `<div class="ln"><span>📍 ${esc(bookVal(it, 'addr'))}</span><button type="button" class="cp" data-k="addr" data-l="주소 복사">복사</button></div>` : '';
      return `<div class="item bk" data-id="${it.date}"><b>${esc(bookVal(it, 'name') || '(이름 없음)')}</b>${bookVal(it, 'org') ? `<p>${esc(bookVal(it, 'org'))}</p>` : ''}${ph}${ad}</div>`;
    }
    return `<div class="item bk" data-id="${it.date}"><b>${esc(bookVal(it, B.main) || '(이름 없음)')}</b>${sub ? `<p>${esc(sub)}</p>` : ''}${acts ? `<div class="acts">${acts}</div>` : ''}</div>`;
  }).join('') || `<p class="hint">아직 없어요. 오른쪽 위 "+ 추가"를 눌러 적어 보세요.</p>`;
}
function openBook(kind) { bookKind = kind; $('bookQ').value = ''; renderBook(); }
$('bookQ').oninput = renderBook;
$('bookList').addEventListener('click', ev => {
  const row = ev.target.closest('.item.bk'); if (!row) return;
  const it = books[bookKind].find(x => x.date === row.dataset.id), b = ev.target.closest('button.cp');
  if (ev.target.closest('a.tel')) return;
  if (b) { copyText(bookVal(it, b.dataset.k), b.dataset.l); return; }
  openBookForm(it);
});
function openBookForm(it) {
  bookCur = it || null; const B = BOOKS[bookKind];
  $('bookFormTitle').textContent = `${B.t} ${it ? '고치기' : '추가'}`;
  $('bookForm').innerHTML = B.f.map(([k, l, ty]) => {
    const v = esc(bookVal(it || {}, k));
    if (ty === 'area') return `<label class="bl${bookKind === 'memo' ? ' big' : ''}">${l}<textarea data-k="${k}">${v}</textarea></label>`;
    if (ty === 'secret') return `<label class="bl">${l}<span class="sec"><input data-k="${k}" type="password" value="${v}" autocomplete="off"><button type="button" class="eye">보기</button></span></label>`;
    return `<label class="bl">${l}<input data-k="${k}" type="${ty === 'tel' ? 'tel' : 'text'}" value="${v}" autocomplete="off"></label>`;
  }).join('');
  $('bookDel').classList.toggle('hidden', !it); $('bookModal').classList.remove('hidden');
}
$('bookForm').addEventListener('click', ev => {
  if (!ev.target.matches('.eye')) return; const i = ev.target.previousElementSibling, on = i.type === 'password';
  i.type = on ? 'text' : 'password'; ev.target.textContent = on ? '숨기기' : '보기';
});
$('bookAdd').onclick = () => openBookForm(null);
$('bookCancel').onclick = () => $('bookModal').classList.add('hidden');
$('bookSave').onclick = async () => {
  const B = BOOKS[bookKind], d = {};
  $('bookForm').querySelectorAll('[data-k]').forEach(x => d[x.dataset.k] = x.value.trim());
  if (!d[B.main]) { toast(B.f.find(f => f[0] === B.main)[1] + '을(를) 적어 주세요'); return; }
  await DB.put({ date: bookCur ? bookCur.date : `bk-${bookKind}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, kind: bookKind, d, deleted: false, updated: Date.now() });
  $('bookModal').classList.add('hidden'); await reload(); renderBook(); Sync.run(true);
};
$('bookDel').onclick = async () => {
  if (!bookCur || !confirm('이 항목을 삭제할까요?')) return;
  await DB.put({ date: bookCur.date, kind: bookKind, deleted: true, updated: Date.now(), d: {} });
  $('bookModal').classList.add('hidden'); await reload(); renderBook(); Sync.run(true);
};

/* ---------- 비밀번호 잠금 ---------- */
const Lock = {
  buf: '', mode: 'unlock', first: '', done: null,
  async hash(p) {
    const salt = ls.get('pinSalt') || (() => { const s = crypto.randomUUID(); ls.set('pinSalt', s); return s; })();
    const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(salt + p));
    return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
  },
  enabled() { return !!ls.get('pinHash'); },
  draw() { $('dots').innerHTML = Array.from({ length: Math.max(4, this.buf.length) }, (_, i) => `<i class="${i < this.buf.length ? 'f' : ''}"></i>`).join(''); },
  open(mode, msg, done) { this.mode = mode; this.buf = ''; this.done = done; $('lockMsg').textContent = msg; this.draw(); $('lock').classList.remove('hidden'); },
  async press(k) {
    if (k === '⌫') this.buf = this.buf.slice(0, -1);
    else if (k === '확인') return this.submit();
    else if (this.buf.length < 6) this.buf += k;
    this.draw();
    if (this.mode === 'unlock' && this.buf.length >= 4 && await this.hash(this.buf) === ls.get('pinHash')) this.submit();
  },
  async submit() {
    if (this.buf.length < 4) return;
    if (this.mode === 'unlock') {
      if (await this.hash(this.buf) === ls.get('pinHash')) { $('lock').classList.add('hidden'); this.done?.(); }
      else { $('lockMsg').textContent = '비밀번호가 달라요'; this.buf = ''; this.draw(); }
    } else if (this.mode === 'new') { this.first = this.buf; this.buf = ''; this.mode = 'confirm'; $('lockMsg').textContent = '한 번 더 입력하세요'; this.draw(); }
    else if (this.mode === 'confirm') {
      if (this.buf === this.first) { ls.set('pinHash', await this.hash(this.buf)); $('lock').classList.add('hidden'); toast('비밀번호를 설정했어요'); renderSettings(); }
      else { this.mode = 'new'; this.buf = ''; $('lockMsg').textContent = '서로 달라요. 새 비밀번호(4~6자리)를 다시 입력하세요'; this.draw(); }
    }
  }
};
$('pad').innerHTML = ['1','2','3','4','5','6','7','8','9','⌫','0','확인'].map(k => `<button data-k="${k}">${k}</button>`).join('');
$('pad').querySelectorAll('button').forEach(b => b.onclick = () => Lock.press(b.dataset.k));
$('pinSet').onclick = () => Lock.open('new', '새 비밀번호(4~6자리)를 입력하세요');
$('pinOff').onclick = () => { if (!Lock.enabled()) return; Lock.open('unlock', '현재 비밀번호를 입력하세요', () => { ls.del('pinHash'); toast('잠금을 껐어요'); renderSettings(); }); };
document.addEventListener('visibilitychange', () => { if (document.hidden && Lock.enabled() && $('lock').classList.contains('hidden')) Lock.open('unlock', '비밀번호를 입력하세요'); });

/* ---------- 설정 / 백업 ---------- */
function renderSettings() {
  $('pinState').textContent = Lock.enabled() ? '잠금이 켜져 있어요.' : '잠금이 꺼져 있어요.';
  $('syncSave').textContent = ls.get('gLinked') ? '지금 동기화' : '구글 드라이브 연결';
  $('syncState').textContent = Sync.status;
}
$('exportBtn').onclick = async () => {
  const blob = new Blob([JSON.stringify(await DB.all())], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `diary-${ymd(new Date())}.json`; a.click();
};
$('importFile').onchange = async ev => {
  try {
    const arr = JSON.parse(await ev.target.files[0].text());
    let n = 0;
    for (const e of arr) { const old = await DB.get(e.date); if (!old || old.updated < e.updated) { await DB.put(e); n++; } }
    await reload(); renderCal(); toast(`${n}개를 가져왔어요`); Sync.run(true);
  } catch { toast('파일을 읽을 수 없어요'); }
  ev.target.value = '';
};

/* ---------- 구글 드라이브 동기화 ---------- */
const nativeDrive = () => window.pcDrive || window.Capacitor?.Plugins?.DriveAuth;
const CLIENT_ID = '1017334692325-jkci67fvglnpdor5bm20eda11lhnt6lt.apps.googleusercontent.com';
const Sync = {
  status: '아직 연결하지 않았어요.', token: null, exp: 0, busy: false,
  loadGsi() {
    return new Promise((res, rej) => {
      if (window.google?.accounts?.oauth2) return res();
      const s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client'; s.onload = res; s.onerror = rej; document.head.appendChild(s);
    });
  },
  async auth(interactive) {
    if (this.token && Date.now() < this.exp) return this.token;
    const nat = nativeDrive();
    if (nat) { // 설치한 PC 프로그램·휴대폰 앱은 자체 로그인 사용
      const r = await nat.getToken({ interactive });
      this.token = r.token; this.exp = Date.now() + (r.expiresIn - 60) * 1000; ls.set('gLinked', '1'); return this.token;
    }
    await this.loadGsi();
    return new Promise((res, rej) => {
      const c = google.accounts.oauth2.initTokenClient({
        client_id: CLIENT_ID, scope: 'https://www.googleapis.com/auth/drive.appdata',
        callback: r => { if (r.error) return rej(new Error(r.error)); this.token = r.access_token; this.exp = Date.now() + (r.expires_in - 60) * 1000; ls.set('gLinked', '1'); res(this.token); },
        error_callback: e => rej(new Error(e.type || 'auth'))
      });
      c.requestAccessToken({ prompt: interactive ? 'consent' : '' });
    });
  },
  async api(path, opt = {}) {
    const r = await fetch('https://www.googleapis.com' + path, { ...opt, headers: { Authorization: 'Bearer ' + this.token, ...(opt.headers || {}) } });
    if (r.status === 401) this.token = null;
    if (!r.ok) throw new Error('드라이브 오류 ' + r.status);
    return r;
  },
  async list() {
    const out = []; let pt = '';
    do {
      const r = await (await this.api(`/drive/v3/files?spaces=appDataFolder&pageSize=1000&fields=nextPageToken,files(id,name,modifiedTime)${pt ? '&pageToken=' + pt : ''}`)).json();
      out.push(...r.files); pt = r.nextPageToken || '';
    } while (pt);
    return out;
  },
  async upload(e, id) {
    const meta = { name: `e_${e.date}.json`, modifiedTime: new Date(e.updated).toISOString(), ...(id ? {} : { parents: ['appDataFolder'] }) };
    const bd = 'diaryb' + Math.random().toString(36).slice(2);
    const body = `--${bd}\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(meta)}\r\n--${bd}\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(e)}\r\n--${bd}--`;
    await this.api(`/upload/drive/v3/files${id ? '/' + id : ''}?uploadType=multipart`, { method: id ? 'PATCH' : 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + bd }, body });
  },
  async run(quiet, interactive) {
    if (this.busy || (quiet && !ls.get('gLinked'))) return;
    if (!navigator.onLine) return;
    this.busy = true; this.status = '동기화 중…'; renderSettingsIfOpen();
    try {
      await this.auth(!!interactive);
      const remote = new Map((await this.list()).map(f => [f.name, f]));
      const local = new Map((await DB.all()).map(e => [e.date, e]));
      const dates = new Set([...local.keys(), ...[...remote.keys()].map(n => n.slice(2, -5))]);
      let up = 0, down = 0;
      for (const d of dates) {
        const l = local.get(d), f = remote.get(`e_${d}.json`), rt = f ? Date.parse(f.modifiedTime) : 0;
        if (l && (!f || l.updated > rt + 1000)) { await this.upload(l, f?.id); up++; }
        else if (f && (!l || rt > l.updated + 1000)) {
          const e = await (await this.api(`/drive/v3/files/${f.id}?alt=media`)).json();
          await DB.put(e); down++;
        }
      }
      await reload(); renderCal();
      this.status = `동기화 완료 (올림 ${up}, 받음 ${down}) ${new Date().toLocaleTimeString('ko-KR')}`;
    } catch (err) { this.status = '동기화 실패: ' + err.message; }
    this.busy = false; renderSettingsIfOpen();
  }
};
function renderSettingsIfOpen() { if (!$('v-set').classList.contains('hidden')) renderSettings(); }
$('syncSave').onclick = () => Sync.run(false, !!nativeDrive() || !ls.get('gLinked'));

/* ---------- 시작 ---------- */
(async function init() {
  const n = new Date(); viewY = n.getFullYear(); viewM = n.getMonth();
  await DB.open(); await reload(); renderCal(); show('v-cal');
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  if (Lock.enabled()) Lock.open('unlock', '비밀번호를 입력하세요', () => Sync.run(true)); else Sync.run(true);
  window.addEventListener('online', () => Sync.run(true));
})();

$('verTag').textContent = 'v' + APP_V;

/* 휴대폰 글씨 크기가 커서 상단 줄이 넘치면 설정 아이콘까지 보이게 줄임 */
function fitTop() {
  const t = $('topTabs'); if (!t.clientWidth) return;
  t.classList.remove('tight', 'tighter');
  if (t.scrollWidth > t.clientWidth) t.classList.add('tight');
  if (t.scrollWidth > t.clientWidth) t.classList.add('tighter');
  document.body.style.paddingTop = t.offsetHeight + 'px'; // 상단 줄 높이만큼 본문을 내림
}
fitTop(); addEventListener('resize', fitTop); addEventListener('load', fitTop); document.fonts?.ready.then(fitTop);

/* 큰 화면(PC)에서 ?fit=1 로 열면 폰 화면 모양을 세로 높이에 맞춰 확대 */
if (/[?&]fit=1/.test(location.search)) {
  document.body.classList.add('fit');
  // 보이는 달의 줄 수에 맞춰 달력 화면이 세로를 가득 채우게 함(5줄 기준 높이 790, 줄마다 +85)
  window.fitScreen = () => {
    const y = typeof viewY === 'number' ? viewY : new Date().getFullYear(), m = typeof viewM === 'number' ? viewM : new Date().getMonth();
    const rows = Math.ceil((new Date(y, m, 1).getDay() + new Date(y, m + 1, 0).getDate()) / 7);
    document.documentElement.style.zoom = Math.max(0.6, Math.min(innerHeight / (790 + (rows - 5) * 85), innerWidth / 480));
  };
  window.fitScreen(); addEventListener('resize', window.fitScreen);
}
