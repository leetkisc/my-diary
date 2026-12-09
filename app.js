'use strict';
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
async function reload() {
  cache = new Map();
  for (const e of await DB.all()) if (!e.deleted) cache.set(e.date, e);
}

/* ---------- 화면 전환 ---------- */
function show(id) {
  document.querySelectorAll('.view').forEach(v => v.classList.toggle('hidden', v.id !== id));
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.v === id));
  $('tabs').classList.toggle('hidden', id === 'v-edit');
  window.scrollTo(0, 0);
}
document.querySelectorAll('#tabs button').forEach(b => b.onclick = () => { show(b.dataset.v); if (b.dataset.v === 'v-search') doSearch(); if (b.dataset.v === 'v-set') renderSettings(); });

/* ---------- 달력 ---------- */
let viewY, viewM, selDate = ymd(new Date());
function renderCal() {
  $('monthTitle').textContent = `${viewY}년 ${viewM + 1}월`;
  const first = new Date(viewY, viewM, 1).getDay();
  const days = new Date(viewY, viewM + 1, 0).getDate();
  const today = ymd(new Date());
  let h = '';
  for (let i = 0; i < first; i++) h += '<div class="cell empty"></div>';
  for (let d = 1; d <= days; d++) {
    const k = `${viewY}-${pad2(viewM + 1)}-${pad2(d)}`;
    const e = cache.get(k), mo = e && moodOf(e);
    h += `<button class="cell${e ? ' has' : ''}${k === today ? ' today' : ''}${k === selDate ? ' sel' : ''}" data-d="${k}"${mo ? ` style="background:${mo.c}"` : ''}>${d}<span class="m">${e && !mo ? '•' : ''}</span></button>`;
  }
  $('grid').innerHTML = h;
  $('legend').innerHTML = MOODS.map(m => `<i style="background:${m.c}">${m.n}</i>`).join('');
  $('grid').querySelectorAll('.cell[data-d]').forEach(c => c.onclick = () => { selDate = c.dataset.d; openEditor(selDate); });
  const list = [...cache.values()].filter(e => e.date.startsWith(`${viewY}-${pad2(viewM + 1)}`)).sort((a, b) => b.date.localeCompare(a.date));
  $('dayList').innerHTML = list.map(e => itemHtml(e)).join('') || '<p class="hint">이 달에는 아직 일기가 없어요. 날짜를 눌러 써 보세요.</p>';
  bindItems($('dayList'));
}
function itemHtml(e, q) {
  const t = e.title || e.body.split('\n')[0] || (e.todos || []).map(x => x.t).find(Boolean) || '(제목 없음)';
  const mo = moodOf(e);
  const hl = s => q ? esc(s).replace(new RegExp(esc(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), m => `<mark>${m}</mark>`) : esc(s);
  return `<div class="item" data-d="${e.date}"><small>${e.date} ${mo ? `<span class="mt" style="background:${mo.c}">${mo.n}</span>` : ''} ${e.weather || ''} ${e.photos?.length ? '📷' + e.photos.length : ''}</small><b>${hl(t)}</b><p>${hl(e.body.replace(/\n/g, ' ').slice(0, 120))}</p></div>`;
}
function bindItems(root) { root.querySelectorAll('.item').forEach(i => i.onclick = () => openEditor(i.dataset.d)); }
$('prevM').onclick = () => { if (--viewM < 0) { viewM = 11; viewY--; } renderCal(); };
$('nextM').onclick = () => { if (++viewM > 11) { viewM = 0; viewY++; } renderCal(); };
$('todayBtn').onclick = () => { const n = new Date(); viewY = n.getFullYear(); viewM = n.getMonth(); selDate = ymd(n); renderCal(); openEditor(selDate); };

/* ---------- 편집기 ---------- */
let cur = null;
function chips(el, list, key) {
  el.innerHTML = list.map(x => `<span class="chip${cur[key] === x ? ' on' : ''}" data-x="${x}">${x}</span>`).join('');
  el.querySelectorAll('.chip').forEach(c => c.onclick = () => { cur[key] = cur[key] === c.dataset.x ? '' : c.dataset.x; chips(el, list, key); autoSave(); });
}
function renderMoods() {
  const sel = moodOf(cur)?.k;
  $('moods').innerHTML = MOODS.map(m => `<div class="mood${m.k === sel ? ' on' : ''}" style="--c:${m.c}" data-k="${m.k}"><b>${m.i}</b>${m.n}</div>`).join('');
  $('moods').querySelectorAll('.mood').forEach(d => d.onclick = () => { cur.mood = d.dataset.k === sel ? '' : d.dataset.k; renderMoods(); autoSave(); });
}
function renderTodos() {
  $('todos').innerHTML = cur.todos.map((t, i) => `<div class="todo${t.d ? ' done' : ''}"><input type="checkbox" data-i="${i}"${t.d ? ' checked' : ''}><input type="text" data-i="${i}" value="${esc(t.t)}" placeholder="할 일 ${i + 1}" maxlength="60"></div>`).join('');
  $('todos').querySelectorAll('input[type=checkbox]').forEach(c => c.onchange = () => { cur.todos[+c.dataset.i].d = c.checked; c.parentNode.classList.toggle('done', c.checked); autoSave(); });
  $('todos').querySelectorAll('input[type=text]').forEach(x => x.oninput = () => { cur.todos[+x.dataset.i].t = x.value; autoSave(); });
}
/* 자동 저장: 쓰다가 잠깐 멈추면 저장, 닫으면 바로 저장 */
let saveTimer = null, syncTimer = null;
const isEmpty = e => !e.title.trim() && !e.body.trim() && !e.photos.length && !e.mood && !e.weather && !e.todos.some(t => t.t.trim());
function autoSave() { $('saveState').textContent = '쓰는 중…'; clearTimeout(saveTimer); saveTimer = setTimeout(flushSave, 700); }
async function flushSave() {
  clearTimeout(saveTimer); saveTimer = null;
  if (!cur || $('v-edit').classList.contains('hidden')) return;
  cur.title = $('title').value.trim(); cur.body = $('body').value;
  if (isEmpty(cur)) { $('saveState').textContent = ''; return; }
  cur.updated = Date.now(); cur.deleted = false;
  await DB.put(structuredClone(cur)); await reload();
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
  cur.todos = Array.from({ length: 3 }, (_, i) => ({ t: cur.todos?.[i]?.t || '', d: !!cur.todos?.[i]?.d }));
  const [y, m, d] = date.split('-').map(Number);
  $('editDate').textContent = `${y}년 ${m}월 ${d}일 ${'일월화수목금토'[new Date(y, m - 1, d).getDay()]}요일`;
  $('title').value = cur.title; $('body').value = cur.body; $('saveState').textContent = '';
  renderMoods(); renderTodos(); chips($('weathers'), WEATHERS, 'weather'); renderPhotos();
  $('delBtn').classList.toggle('hidden', !(e && !e.deleted));
  show('v-edit');
}
$('backBtn').onclick = async () => { await flushSave(); show('v-cal'); renderCal(); clearTimeout(syncTimer); Sync.run(true); };
$('delBtn').onclick = async () => {
  if (!confirm('이 날의 일기를 삭제할까요?')) return;
  clearTimeout(saveTimer); saveTimer = null;
  await DB.put({ date: cur.date, deleted: true, updated: Date.now(), title: '', body: '', photos: [] });
  await reload(); show('v-cal'); renderCal(); Sync.run(true);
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
  const list = [...cache.values()].filter(e => !q || (e.title + '\n' + e.body).toLowerCase().includes(q.toLowerCase())).sort((a, b) => b.date.localeCompare(a.date));
  $('results').innerHTML = list.map(e => itemHtml(e, q)).join('') || '<p class="hint">찾는 일기가 없어요.</p>';
  bindItems($('results'));
}
$('q').oninput = doSearch;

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
      const dates = new Set([...local.keys(), ...[...remote.keys()].map(n => n.slice(2, 12))]);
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
$('syncSave').onclick = () => Sync.run(false, !ls.get('gLinked'));

/* ---------- 시작 ---------- */
(async function init() {
  const n = new Date(); viewY = n.getFullYear(); viewM = n.getMonth();
  await DB.open(); await reload(); renderCal(); show('v-cal');
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  if (Lock.enabled()) Lock.open('unlock', '비밀번호를 입력하세요', () => Sync.run(true)); else Sync.run(true);
  window.addEventListener('online', () => Sync.run(true));
})();
