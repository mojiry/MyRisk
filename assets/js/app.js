(() => {
'use strict';

const $ = (s, r = document) => r.querySelector(s);
const NS = 'http://www.w3.org/2000/svg';
const PALETTE = ['#eab308', '#3b82f6', '#22c55e', '#a855f7', '#f97316', '#14b8a6', '#ec4899', '#cbd5e1'];
const SYM = { infantry: '🪖', cavalry: '🐎', artillery: '💣', wild: '🃏' };
const SYMN = { infantry: 'پیاده‌نظام', cavalry: 'سواره‌نظام', artillery: 'توپخانه', wild: 'جوکر' };
const LEVELS = { easy: 'خنگول', medium: 'زرنگ', hard: 'نابغه' };
const PIPS = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
const HEX_R = 23;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const fa = n => Number(n).toLocaleString('fa-IR');
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get: k => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } },
};
// A seat token is stored per game; as a remote guest it gets its own key so a host and a guest tab in one browser never mix.
const tkey = id => (window.Net && Net.isRemote(id) ? 'j:' : '') + id;
const tokens = {
  all: () => { try { return JSON.parse(store.get('risk_tokens') || '{}'); } catch { return {}; } },
  get: id => tokens.all()[tkey(id)] || '',
  has: id => !!(tokens.all()[id] || tokens.all()['j:' + id]),
  set: (id, t) => { const a = tokens.all(); a[tkey(id)] = t; store.set('risk_tokens', JSON.stringify(a)); },
};

let MAP = null;          // static map payload
let S = null;            // latest game state
let G = null;            // connection: {id, token, seat, seq}
let sel = { from: null, to: null };
let busy = false;
let placeAmt = 1;
let aiTimer = null;
let pollTimer = null;
let polling = false;
let missionShown = false;
let lastLogKey = '';
let diceToken = 0;
let isTouch = false;
let view = null;
let dragged = false;
const els = {};          // territory id -> {g, hex, cnt, lbl}
let fxLayer = null;
let prevArmies = {};

async function api(action, data = {}) {
  if (window.Net) return Net.call({ action, ...data });     // static build: engine runs in the browser (see net.js)
  try {
    const r = await fetch('api.php', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...data }) });
    return await r.json();
  } catch {
    return { ok: false, error: 'ارتباط با سرور برقرار نشد.' };
  }
}
const stat = n => { if (window.Stats) Stats.ev(n); };
const roomQuery = id => (window.Net && Net.isRemote(id) ? '?join=' : '?room=') + id;
const gapi = (action, extra = {}) => api(action, { id: G.id, token: G.token, since: G.seq, ...extra });

function show(screen) {
  ['lobby', 'room', 'game', 'report'].forEach(s => $('#' + s).classList.toggle('hidden', s !== screen));
}

/* ======================================================================
   LOBBY — create a room
   ====================================================================== */
const cfg = { count: 4, players: [] };

function initLobby() {
  for (let i = 0; i < 6; i++) {
    cfg.players.push({ name: i === 0 ? (store.get('risk_name') || 'میزبان') : `ربات ${fa(i)}`, type: i === 1 ? 'human' : 'ai', level: 'medium', color: PALETTE[i] });
  }
  document.querySelectorAll('.choices').forEach(group => {
    group.addEventListener('change', () => {
      group.querySelectorAll('.choice').forEach(c => c.classList.toggle('active', c.querySelector('input').checked));
      $('#starRow').classList.toggle('hidden', $('input[name=cards]:checked').value !== 'stars');
    });
  });
  const seg = $('#countSeg');
  for (let n = 2; n <= 6; n++) {
    const b = document.createElement('button');
    b.textContent = fa(n) + ' نفر';
    b.dataset.n = n;
    b.onclick = () => { cfg.count = n; renderPlayerRows(); };
    seg.appendChild(b);
  }
  $('#startBtn').onclick = createRoom;
  $('#savedToggle').onclick = () => { $('#savedBox').classList.add('open'); loadSaved(); };
  $('#savedClose').onclick = () => $('#savedBox').classList.remove('open');
  $('#roomGo').onclick = () => { const c = $('#roomCode').value.trim().toLowerCase(); if (c) openRoom(c); };
  if (window.Net) document.body.classList.add('static-mode');
  renderPlayerRows();
  const qs = new URLSearchParams(location.search);
  const room = qs.get('room') || qs.get('join');
  if (window.Net && qs.get('join')) Net.setRemote(room);
  if (room) openRoom(room); else loadSaved();
}

function renderPlayerRows() {
  document.querySelectorAll('#countSeg button').forEach(b => b.classList.toggle('active', +b.dataset.n === cfg.count));
  const box = $('#playerRows');
  box.innerHTML = '';
  cfg.players.slice(0, cfg.count).forEach((p, i) => {
    const row = document.createElement('div');
    row.className = 'prow';
    const host = i === 0;
    row.innerHTML = `<div class="swatch" style="background:${p.color};color:${p.color}" title="تغییر رنگ"></div>
      ${host || p.type === 'ai' ? `<input type="text" maxlength="20" value="${esc(p.name)}" placeholder="نام">` : '<div class="seat-open">صندلی برای دوست شما</div>'}
      ${host ? '<div class="tag-host">👑 شما</div>' : `<select class="sel-type"><option value="human"${p.type === 'human' ? ' selected' : ''}>👤 انسان (آنلاین)</option><option value="ai"${p.type === 'ai' ? ' selected' : ''}>🤖 ربات</option></select>`}
      ${!host && p.type === 'ai' ? `<select class="sel-level">${Object.entries(LEVELS).map(([k, v]) => `<option value="${k}"${p.level === k ? ' selected' : ''}>${v}</option>`).join('')}</select>` : ''}`;
    row.querySelector('.swatch').onclick = () => {
      const used = cfg.players.slice(0, cfg.count).map(x => x.color);
      let idx = PALETTE.indexOf(p.color);
      do { idx = (idx + 1) % PALETTE.length; } while (used.includes(PALETTE[idx]));
      p.color = PALETTE[idx];
      renderPlayerRows();
    };
    const inp = row.querySelector('input'); if (inp) inp.oninput = e => { p.name = e.target.value; };
    const st = row.querySelector('.sel-type'); if (st) st.onchange = e => { p.type = e.target.value; renderPlayerRows(); };
    const sl = row.querySelector('.sel-level'); if (sl) sl.onchange = e => { p.level = e.target.value; };
    box.appendChild(row);
  });
}

async function createRoom() {
  const btn = $('#startBtn');
  btn.disabled = true;
  const r = await api('create', {
    options: {
      win: $('input[name=win]:checked').value,
      cards: $('input[name=cards]:checked').value,
      starThreshold: +$('#starThreshold').value || 10,
    },
    players: cfg.players.slice(0, cfg.count),
  });
  btn.disabled = false;
  if (!r.ok) return toast(r.error, 'err');
  tokens.set(r.state.id, r.token);
  stat(`create-p${cfg.count}-${$('input[name=win]:checked').value}-${$('input[name=cards]:checked').value}`);
  G = { id: r.state.id, token: r.token, seat: 0, seq: r.seq };
  showRoom(r.state);
}

/* ======================================================================
   LOBBY — saved / open games
   ====================================================================== */
async function loadSaved() {
  const r = await api('list');
  const box = $('#savedList');
  box.innerHTML = '';
  if (!r.ok || !r.games.length) { box.innerHTML = '<div style="color:var(--mute)">هنوز بازی‌ای ساخته نشده است.</div>'; return; }
  const live = r.games.filter(g => !g.over), done = r.games.filter(g => g.over);
  const section = (title, list, render) => {
    if (!list.length) return;
    const h = document.createElement('h3');
    h.className = 'saved-h';
    h.textContent = title;
    box.appendChild(h);
    const grid = document.createElement('div');
    grid.className = 'saved-grid';
    list.forEach(g => grid.appendChild(render(g)));
    box.appendChild(grid);
  };
  section('🎮 بازی‌های جاری و اتاق‌ها', live, g => {
    const mine = g.backup || tokens.has(g.id);
    const open = g.players.filter(p => p.type === 'human' && !p.claimed).length;
    const status = g.backup ? `🗂️ نسخهٔ پشتیبان — دور ${fa(g.turn)}` : g.phase === 'lobby' ? `⏳ اتاق انتظار${open ? ` (${fa(open)} صندلی خالی)` : ''}` : `⚔️ در جریان — دور ${fa(g.turn)}`;
    const d = document.createElement('div');
    d.className = 'saved';
    d.innerHTML = `<b>${status}</b>
      <small>${g.win === 'mission' ? 'ماموریت مخفی' : 'تسخیر جهان'} · ${new Date(g.updated * 1000).toLocaleString('fa-IR')}</small>
      <div class="dots">${g.players.map(p => `<i class="${p.alive ? '' : 'dead'}" style="background:${p.color}" title="${esc(p.name)}"></i>`).join('')}</div><div class="row"></div>`;
    const row = d.querySelector('.row');
    row.appendChild(btn(mine ? 'ادامه' : g.phase === 'lobby' && open ? 'پیوستن' : 'تماشا', 'btn sm primary', () => openRoom(g.id)));
    row.appendChild(btn('کد', 'btn sm', () => { navigator.clipboard?.writeText(g.id); toast('کد اتاق کپی شد: ' + g.id); }));
    if (mine) row.appendChild(btn('حذف', 'btn sm', async () => { const x = await api('delete', { id: g.id, token: tokens.get(g.id) }); if (!x.ok) toast(x.error, 'err'); loadSaved(); }));
    return d;
  });
  section('🏆 تاریخچهٔ بازی‌ها', done, g => {
    const wt = WIN_TYPES[g.winType] || WIN_TYPES.last;
    const d = document.createElement('div');
    d.className = 'saved done';
    d.style.setProperty('--wc', g.winColor || '#fbbf24');
    d.innerHTML = `<div class="done-top"><span class="done-trophy">🏆</span><div><b style="color:${g.winColor || '#fbbf24'}">${esc(g.winner || '—')}</b><small>${wt.icon} ${wt.label}</small></div></div>
      <div class="dots">${g.players.map(p => `<i class="${p.alive ? '' : 'dead'}" style="background:${p.color}" title="${esc(p.name)}"></i>`).join('')}</div>
      <small>${fa(g.turn)} دور · ${new Date((g.endedAt || g.updated) * 1000).toLocaleString('fa-IR')}</small><div class="row"></div>`;
    const row = d.querySelector('.row');
    row.appendChild(btn('📊 گزارش', 'btn sm primary', () => showReport(g.id)));
    if (g.backup || tokens.get(g.id)) row.appendChild(btn('حذف', 'btn sm', async () => { await api('delete', { id: g.id, token: tokens.get(g.id) }); loadSaved(); }));
    return d;
  });
}

function btn(text, cls, fn) {
  const b = document.createElement('button');
  b.className = cls;
  b.textContent = text;
  b.onclick = fn;
  return b;
}

/* ======================================================================
   END-OF-GAME REPORT
   ====================================================================== */
const WIN_TYPES = {
  world: { icon: '🌍', label: 'تسخیر کل جهان' },
  mission: { icon: '🎯', label: 'تکمیل ماموریت مخفی' },
  last: { icon: '☠️', label: 'نابودی همهٔ رقبا' },
};
const MEDALS = ['🥇', '🥈', '🥉'];

async function showReport(id) {
  if (!MAP) { const m = await api('map'); if (!m.ok) return toast(m.error, 'err'); MAP = m.map; }
  const r = await api('report', { id });
  if (!r.ok) { toast(r.error, 'err'); return leaveToLobby(); }
  clearInterval(pollTimer);
  clearTimeout(aiTimer);
  await Spr.init([PALETTE[0]]);
  S = null;
  G = null;
  base = null;
  closeModal();
  history.replaceState(null, '', roomQuery(id));
  $('#reportBody').innerHTML = reportHtml(r.report);
  show('report');
  $('#report').scrollTop = 0;
  $('#rpBack').onclick = leaveToLobby;
  setTimeout(() => $('#reportBody').classList.add('go'), 60);
  burstConfetti();
}

function burstConfetti() {
  const c = $('#confetti');
  c.classList.remove('hidden');
  c.innerHTML = '';
  for (let i = 0; i < 90; i++) {
    const p = document.createElement('i');
    p.style.cssText = `left:${Math.random() * 100}%;background:${PALETTE[i % 8]};animation-duration:${2.5 + Math.random() * 3}s;animation-delay:${Math.random() * 1.2}s`;
    c.appendChild(p);
  }
  setTimeout(() => c.classList.add('hidden'), 6500);
}

function reportHtml(rp) {
  const pl = rp.players;
  const w = pl[0];
  const wt = WIN_TYPES[rp.winType] || WIN_TYPES.last;
  const mins = Math.max(1, Math.round((rp.endedAt - rp.created) / 60));
  const total = Object.keys(MAP.territories).length;
  const kind = p => p.type === 'ai' ? `AI · ${LEVELS[p.level]}` : 'انسان';

  const hero = `<section class="rp-hero" style="--wc:${w.color}">
    <div class="rp-trophy">${(Spr.ready && Spr.icon('ic_trophy', 104)) || '🏆'}</div>
    <div class="rp-winlabel">برندهٔ بازی</div>
    <h1 style="color:${w.color}">${esc(w.name)}</h1>
    <div class="rp-badge">${wt.icon} ${wt.label}</div>
    <p class="rp-why">${esc(rp.winText || '')}</p>
    <div class="rp-meta">
      <span>⏱ ${fa(mins)} دقیقه</span><span>🔁 ${fa(rp.turn)} دور</span>
      <span>🃏 ${rp.options.cards === 'stars' ? 'کارت ستاره‌ای' : 'کارت کلاسیک'}</span>
      <span>📅 ${new Date(rp.endedAt * 1000).toLocaleString('fa-IR')}</span>
    </div></section>`;

  const order = pl.length >= 3 ? [pl[1], pl[0], pl[2]] : pl.length === 2 ? [pl[1], pl[0]] : [pl[0]];
  const heights = { 1: 190, 2: 140, 3: 105 };
  const podium = `<section class="rp-podium">${order.map(p => `
    <div class="pod" style="--pc:${p.color};--h:${heights[p.rank] || 90}px;--d:${p.rank === 1 ? 0.5 : p.rank === 2 ? 0.2 : 0.35}s">
      <div class="pod-name">${esc(p.name)}</div>
      <div class="pod-num">${fa(p.territories)}<small>قلمرو</small></div>
      <div class="pod-bar"><span class="medal">${MEDALS[p.rank - 1] || '🎖'}</span><b>${fa(p.rank)}</b></div>
    </div>`).join('')}</section>`;

  const cards = pl.map((p, i) => {
    const st = p.stats;
    const chips = [
      ['⚔️', 'دور حمله', st.attacks], ['☠️', 'نیروی نابودشده', st.killed], ['🩸', 'تلفات', st.lost],
      ['🏴', 'فتوحات', st.conquered], ['💀', 'حذف رقبا', st.eliminated], ['🃏', 'مبادلهٔ کارت', st.traded],
    ].map(([ic, lb, v]) => `<div class="chip2"><span>${ic}</span><b>${fa(v)}</b><small>${lb}</small></div>`).join('');
    const mission = p.mission ? `<div class="rp-mission ${p.missionDone ? 'ok' : 'no'}"><span>🎯</span><div>${esc(p.mission)}</div><b>${p.missionDone ? '✓ انجام شد' : '✗ ناتمام'}</b></div>` : '';
    const conts = p.continents.length ? `<div class="rp-conts">${p.continents.map(c => `<span style="--cc:${MAP.continents[c].color}">${esc(MAP.continents[c].name)}</span>`).join('')}</div>` : '';
    return `<article class="rp-card ${p.winner ? 'win' : ''} ${p.alive ? '' : 'out'}" style="--pc:${p.color};--d:${0.15 * i}s">
      <header><span class="rk">${MEDALS[p.rank - 1] || '#' + fa(p.rank)}</span><i class="dot"></i><b>${esc(p.name)}</b><span class="tag">${kind(p)}</span>${p.winner ? '<span class="crown">👑</span>' : ''}</header>
      <div class="rp-status">${p.alive ? '✅ تا پایان در بازی ماند' : `💀 در دور ${fa(p.outTurn || 0)} حذف شد`}</div>
      <div class="rp-big">
        <div><b>${fa(p.territories)}</b><small>قلمرو از ${fa(total)}</small></div>
        <div><b>${fa(p.armies)}</b><small>سرباز در پایان</small></div>
        <div><b>${fa(p.cards)}</b><small>کارت باقی‌مانده</small></div>
      </div>
      <div class="rp-meter"><span style="--w:${(p.territories / total * 100).toFixed(1)}%"></span></div>
      <div class="rp-chips">${chips}</div>${conts}${mission}
    </article>`;
  }).join('');

  const share = `<div class="rp-share">${pl.filter(p => p.territories).map(p => `<span style="--pc:${p.color};--w:${(p.territories / total * 100).toFixed(2)}%" title="${esc(p.name)}">${p.territories > 2 ? fa(p.territories) : ''}</span>`).join('')}</div>`;

  return hero + podium + `<section class="rp-cards">${cards}</section>
    <section class="rp-panel"><h2>🗺 سهم از جهان در پایان بازی</h2>${share}
      <div class="rp-legend">${pl.map(p => `<span><i style="background:${p.color}"></i>${esc(p.name)}</span>`).join('')}</div></section>
    <section class="rp-two">
      <div class="rp-panel"><h2>📈 روند تعداد قلمروها</h2>${historyChart(rp, total)}</div>
      <div class="rp-panel"><h2>🧭 نقشهٔ پایانی</h2>${finalMap(rp)}</div>
    </section>`;
}

function historyChart(rp, total) {
  const h = rp.history || [];
  if (h.length < 2) return '<div style="color:var(--mute)">دادهٔ کافی برای رسم نمودار نیست.</div>';
  const W = 640, H = 250, L = 34, R = 12, T0 = 12, B = 28;
  const x = i => L + (W - L - R) * i / (h.length - 1);
  const y = v => T0 + (H - T0 - B) * (1 - v / total);
  const grid = [0, 10, 20, 30, 40].map(v => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="gl"/><text x="${L - 6}" y="${y(v) + 4}" class="gt" text-anchor="end">${fa(v)}</text>`).join('');
  const step = Math.max(1, Math.ceil(h.length / 8));
  const xl = h.map((r, i) => i % step === 0 || i === h.length - 1 ? `<text x="${x(i)}" y="${H - 8}" class="gt" text-anchor="middle">${fa(r.t)}</text>` : '').join('');
  const lines = rp.players.map(p => {
    const d = h.map((r, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(r.v[p.id] || 0).toFixed(1)}`).join(' ');
    const last = h[h.length - 1].v[p.id] || 0;
    return `<path d="${d}" pathLength="1" class="ln" style="stroke:${p.color}"/><circle cx="${x(h.length - 1)}" cy="${y(last)}" r="4.5" fill="${p.color}" stroke="#fff" stroke-width="1.5"/>`;
  }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" class="rp-chart">${grid}${xl}<text x="${W / 2}" y="${H}" class="gt" text-anchor="middle" style="opacity:.0">.</text>${lines}</svg><div class="rp-xl">شمارهٔ دور</div>`;
}

function finalMap(rp) {
  const hexes = Object.values(MAP.territories).map(t => {
    const st = rp.territories[t.id];
    const col = rp.players.find(p => p.id === st.owner).color;
    const pts = Array.from({ length: 6 }, (_, i) => { const a = Math.PI / 180 * (60 * i - 30); return `${(t.x + 15 * Math.cos(a)).toFixed(1)},${(t.y + 15 * Math.sin(a)).toFixed(1)}`; }).join(' ');
    return `<polygon points="${pts}" fill="${col}" stroke="#fff" stroke-width="1.6"/><text x="${t.x}" y="${t.y + 4.5}" class="mc">${st.armies}</text>`;
  }).join('');
  return `<svg viewBox="0 0 ${MAP.width} ${MAP.height}" class="rp-map"><image href="${MAP.image}" width="${MAP.width}" height="${MAP.height}" preserveAspectRatio="none"/>${hexes}</svg>`;
}

/* ======================================================================
   OPEN A ROOM / GAME (resume, join or spectate)
   ====================================================================== */
async function openRoom(id) {
  $('#savedBox').classList.remove('open');
  // Static build: a game that is not stored in this browser belongs to a remote host (we are a guest).
  if (window.Net && !Net.hasLocal(id)) Net.setRemote(id);
  else if (window.Net && Net.hasOtherHumans(id)) {
    // A former host coming back: if the game has been taken over meanwhile, continue as a guest of the new host.
    const w = await Net.whois(id);
    if (w && w.epoch > Net.localEpoch(id)) {
      const t = tokens.get(id);
      Net.demote(id);
      stat('host-return');
      if (t) tokens.set(id, t);
      toast('میزبان جدیدی بازی را ادامه داده؛ به‌عنوان مهمان وصل می‌شوید.', 'ok');
    }
  }
  G = { id, token: tokens.get(id), seat: null, seq: 0 };
  const r = await api('state', { id, token: G.token });
  if (!r.ok) { G = null; toast(r.error, 'err'); return leaveToLobby(); }
  G.seat = r.seat;
  G.seq = r.seq;
  const st = r.state;
  history.replaceState(null, '', roomQuery(id));
  if (st.phase === 'over') return showReport(id);
  if (st.phase !== 'lobby') return enterGame(st);
  if (G.seat !== null) return showRoom(st);
  if (!st.players.some(p => p.type === 'human' && !p.claimed)) {
    toast('این اتاق پر است.', 'err');
    G = null;
    return leaveToLobby();
  }
  show('lobby');
  showModal(`<h2>🎮 پیوستن به بازی</h2><p>نام خود را وارد کنید تا یک صندلی برایتان رزرو شود.</p>
    <input type="text" id="joinName" maxlength="20" placeholder="نام شما" value="${esc(store.get('risk_name') || '')}" style="width:100%;margin-bottom:6px">
    <div class="actions"><button class="btn" id="jNo">انصراف</button><button class="btn primary" id="jYes">پیوستن</button></div>`, m => {
    $('#joinName', m).focus();
    $('#jNo', m).onclick = () => { closeModal(); G = null; leaveToLobby(); };
    $('#jYes', m).onclick = async () => {
      const nm = $('#joinName', m).value.trim();
      if (!nm) return toast('لطفاً نام خود را وارد کنید.', 'err');
      store.set('risk_name', nm);
      const x = await api('join', { id, name: nm });
      if (!x.ok) return toast(x.error, 'err');
      tokens.set(id, x.token);
      stat('guest-join');
      G = { id, token: x.token, seat: x.seat, seq: x.seq };
      closeModal();
      showRoom(x.state);
    };
  });
}

function leaveToLobby() {
  base = null;
  if (window.Net && G && Net.isRemote(G.id)) Net.setRemote(G.id, false);
  $('#savedBox').classList.remove('open');
  clearInterval(pollTimer);
  clearTimeout(aiTimer);
  S = null;
  G = null;
  closeModal();
  history.replaceState(null, '', location.pathname);
  show('lobby');
  loadSaved();
}

/* ---------------------------------------------------------- waiting room */
let lanInfo = null;
async function lanAddresses() {
  if (window.Net) return { ips: [], port: 0 };
  if (!lanInfo) { const i = await api('info'); lanInfo = i.ok ? i : { ips: [], port: location.port || 80 }; }
  return lanInfo;
}
/* Builds the invite link with the machine's real LAN address (192.168.x.x preferred over virtual adapters). */
async function inviteUrl(id, ip) {
  if (window.Net) return location.origin + location.pathname.replace(/[^/]*$/, '') + '?join=' + id;
  const { ips, port: srvPort } = await lanAddresses();
  let host = location.hostname, port = location.port;
  const isLocal = ['localhost', '127.0.0.1', '::1', '[::1]'].includes(host);
  const isVirtual = h => /^172\.(1[6-9]|2\d|3[01])\./.test(h) && ips.some(x => x.startsWith('192.168.') || x.startsWith('10.'));
  const chosen = ip || (isLocal || isVirtual(host) ? ips[0] : null);
  if (chosen) { host = chosen; port = String(srvPort); }
  const path = location.pathname.replace(/[^/]*$/, '');
  return `${location.protocol}//${host}${port && port !== '80' ? ':' + port : ''}${path}?room=${id}`;
}

async function showRoom(st) {
  show('room');
  history.replaceState(null, '', roomQuery(G.id));
  const url = await inviteUrl(G.id);
  $('#inviteLink').value = url;
  $('#copyInvite').onclick = () => { navigator.clipboard?.writeText($('#inviteLink').value); toast('لینک کپی شد', 'ok'); };
  const { ips } = await lanAddresses();
  const box = $('#ipChoices');
  box.innerHTML = ips.length > 1 ? '<small style="color:var(--mute)">آدرس شبکهٔ دیگر؟</small>' : '';
  if (ips.length > 1) ips.forEach(ip => box.appendChild(btn(ip, 'btn sm', async () => { $('#inviteLink').value = await inviteUrl(G.id, ip); })));
  $('#lanHint').textContent = window.Net
    ? 'لینک را برای دوستانتان بفرستید؛ هرکجا که باشند می‌توانند وصل شوند. بازی در مرورگر شما اجرا می‌شود، پس تا پایان بازی این صفحه (یا برنامه) را باز نگه دارید.'
    : 'دوستانتان باید به همین Wi-Fi/شبکه وصل باشند. اگر باز نشد، فایروال ویندوز را برای پورت وب‌سرور (Apache/PHP) روی شبکهٔ خصوصی مجاز کنید.';
  $('#roomLeave').onclick = leaveToLobby;
  $('#fillAi').onchange = () => renderSeats(lastRoomState);
  $('#beginBtn').onclick = async () => {
    const r = await gapi('start', { fillAi: $('#fillAi').checked });
    if (!r.ok) return toast(r.error, 'err');
    stat(r.state.players.filter(p => p.type === 'human').length > 1 ? 'start-online' : 'start-solo');
    clearInterval(pollTimer);
    G.seq = r.seq;
    enterGame(r.state);
  };
  renderSeats(st);
  clearInterval(pollTimer);
  pollTimer = setInterval(async () => {
    const r = await gapi('state');
    if (!r.ok || !G) return;
    G.seq = r.seq;
    if (r.state.phase !== 'lobby') { clearInterval(pollTimer); enterGame(r.state); } else renderSeats(r.state);
  }, 1500);
}

let lastRoomState = null;
function renderSeats(st) {
  lastRoomState = st;
  $('#roomSub').textContent = st.options.win === 'mission' ? 'ماموریت مخفی' : 'تسخیر جهان';
  if ($('#seatList').contains(document.activeElement)) return;   // don't clobber a name being typed
  const hostSeat = st.host ?? 0;
  const isHost = G.seat === hostSeat;
  $('#seatList').innerHTML = st.players.map(p => {
    const editable = p.id === G.seat || (isHost && p.type === 'ai');
    const name = editable ? `<input type="text" class="seat-name" data-seat="${p.id}" maxlength="20" value="${esc(p.name)}" title="تغییر نام">` : `<b>${esc(p.name)}</b>`;
    const level = isHost && p.type === 'ai'
      ? `<select class="seat-level" data-seat="${p.id}">${Object.entries(LEVELS).map(([k, v]) => `<option value="${k}"${p.level === k ? ' selected' : ''}>🤖 ${v}</option>`).join('')}</select>`
      : `<span>${p.type === 'ai' ? `🤖 ربات — ${LEVELS[p.level]}` : p.claimed ? (p.id === hostSeat ? '👑 میزبان' : '✅ پیوسته') : '⏳ صندلی خالی'}</span>`;
    return `<div class="seat ${p.claimed ? '' : 'empty'}"><i style="background:${p.color}"></i>${name}${p.id === G.seat ? '<small>(شما)</small>' : ''}${level}</div>`;
  }).join('');
  const save = async (seat, name, level) => {
    const r = await gapi('rename', { seat, name, level });
    if (!r.ok) toast(r.error, 'err'); else { G.seq = r.seq; if (name && seat === G.seat) store.set('risk_name', name); renderSeats(r.state); }
  };
  document.querySelectorAll('#seatList .seat-name').forEach(el => el.onchange = () => save(+el.dataset.seat, el.value, undefined));
  document.querySelectorAll('#seatList .seat-level').forEach(el => el.onchange = () => {
    const nm = el.closest('.seat').querySelector('.seat-name');
    save(+el.dataset.seat, nm ? nm.value : st.players[+el.dataset.seat].name, el.value);
  });
  const host = G.seat === hostSeat;
  $('#hostControls').classList.toggle('hidden', !host);
  $('#guestWait').classList.toggle('hidden', host);
  const openSeats = st.players.filter(p => p.type === 'human' && !p.claimed).length;
  $('#beginBtn').textContent = openSeats && !$('#fillAi').checked ? `شروع (${fa(openSeats)} صندلی هنوز خالی است)` : 'شروع بازی';
}

/* ======================================================================
   GAME ENTRY / STATE / POLLING
   ====================================================================== */
async function enterGame(state) {
  if (!MAP) {
    const r = await api('map');
    if (!r.ok) return toast(r.error, 'err');
    MAP = r.map;
  }
  await Spr.init(state.players.map(p => p.color));
  show('game');
  closeModal();
  buildMap();
  sel = { from: null, to: null };
  lastLogKey = '';
  prevArmies = {};
  missionShown = false;
  busy = false;
  history.replaceState(null, '', roomQuery(G.id));
  setState(state);
  clearInterval(pollTimer);
  pollTimer = setInterval(poll, 1200);
  postUpdate();
}

/* For the personal panel: what changed for me since my turn began / since it ended. */
let base = null;
function trackBaseline(prev, next) {
  if (G.seat === null) return;
  const me = next.players[G.seat];
  const was = prev && prev.phase !== 'over' && prev.current === G.seat;
  const now = next.phase !== 'over' && next.current === G.seat;
  if (!prev || !base || (now && !was)) base = { t: me.territories, a: me.armies, label: 'از ابتدای نوبتت' };
  else if (was && !now) base = { t: me.territories, a: me.armies, label: 'از پایان نوبتت' };
}

function setState(state) {
  trackBaseline(S, state);
  S = state;
  sanitizeSel();
  renderAll();
}

const cur = () => S.players[S.current];
const isMyTurn = () => S && S.phase !== 'over' && G.seat !== null && S.current === G.seat;
const isAiTurn = () => S && S.phase !== 'over' && cur().type === 'ai';
const T = id => S.territories[id];
const tname = id => MAP.territories[id].name;
const pcolor = pid => S.players[pid].color;

/* Free moves are allowed in every phase of my own turn, so a selection stays valid across phases. */
function canSelectFrom(id) {
  return isMyTurn() && !S.pendingConquest && T(id).owner === S.current && T(id).armies >= 2
    && !(S.phase === 'draft' && S.pending > 0);
}

function sanitizeSel() {
  if (sel.from && !canSelectFrom(sel.from)) sel.from = null;
  if (sel.to && (!sel.from || !MAP.territories[sel.from].neighbors.includes(sel.to))) sel.to = null;
  if (!sel.from) sel.to = null;
}

async function poll() {
  if (busy || polling || !S || !G) return;
  polling = true;
  const r = await gapi('state', { version: S.version, seat: G.seat });
  polling = false;
  if (r.ok && !r.unchanged && !busy && S) await applyResult(r);
}

/* Applies a server response: animate the events we haven't shown yet, then render the new state. */
async function applyResult(r) {
  if (!S || r.state.version <= S.version) return;
  busy = true;
  renderDock();
  const evs = (r.events || []).filter(e => e.s > G.seq);
  G.seq = Math.max(G.seq, r.seq);
  if (evs.length <= 30) await playEvents(evs, r.state);
  busy = false;
  setState(r.state);
  postUpdate();
}

async function act(action, data = {}) {
  if (busy) return;
  busy = true;
  renderDock();
  const r = await gapi(action, data);
  busy = false;
  if (!r.ok) {
    if (!r.stale && !(r.net && action === 'ai_step')) toast(r.error, 'err');
    renderDock();
    return r;
  }
  await applyResult(r);
  return r;
}

/* After every state change decide what happens next (AI driving, modals, victory). */
function postUpdate() {
  clearTimeout(aiTimer);
  if (S.phase === 'over') return showVictory();
  if (isMyTurn() && S.pendingConquest) return showOccupy();
  if (isMyTurn() && S.phase === 'draft' && S.me && S.me.canTrade) {   // remind the player once per turn
    const key = S.turn + ':' + S.current;
    if (key !== lastTradePrompt) { lastTradePrompt = key; return showTradePrompt(); }
  }
  if (isAiTurn()) {
    if (window.Net && Net.isRemote(G.id) && Net.hostAge(G.id) > 20000) return;   // host unreachable: nothing can be stepped
    // Every connected client may drive the computer; the version check lets only one step win.
    const v = S.version;
    aiTimer = setTimeout(() => { if (S && S.version === v && !busy && isAiTurn()) act('ai_step', { version: v }); }, 500);
  }
}

/* ======================================================================
   MAP RENDERING (with pan / zoom for phones)
   ====================================================================== */
function svgEl(name, attrs = {}, parent) {
  const e = document.createElementNS(NS, name);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (parent) parent.appendChild(e);
  return e;
}

function hexPoints(cx, cy, r) {
  const pts = [];
  for (let i = 0; i < 6; i++) {
    const a = Math.PI / 180 * (60 * i - 30);
    pts.push((cx + r * Math.cos(a)).toFixed(1) + ',' + (cy + r * Math.sin(a)).toFixed(1));
  }
  return pts.join(' ');
}

function buildMap() {
  const svg = $('#map');
  svg.innerHTML = '';
  setView({ x: 0, y: 0, w: MAP.width, h: MAP.height });
  const defs = svgEl('defs', {}, svg);
  defs.innerHTML = SOLDIER_DEFS + '<radialGradient id="gloss" cx="35%" cy="25%" r="80%"><stop offset="0" stop-color="#fff" stop-opacity=".5"/><stop offset=".6" stop-color="#fff" stop-opacity="0"/></radialGradient>';
  svgEl('rect', { width: MAP.width, height: MAP.height, fill: '#0b2a4a' }, svg);
  svgEl('image', { href: MAP.image, x: 0, y: 0, width: MAP.width, height: MAP.height, preserveAspectRatio: 'none' }, svg);
  svgEl('rect', { width: MAP.width, height: MAP.height, fill: '#050b16', opacity: .12 }, svg);

  const terr = MAP.territories;
  const links = svgEl('g', {}, svg);
  const drawn = new Set();
  for (const t of Object.values(terr)) {
    for (const n of t.neighbors) {
      const key = [t.id, n].sort().join('|');
      if (drawn.has(key) || MAP.wrap.some(w => w.includes(t.id) && w.includes(n))) continue;
      drawn.add(key);
      const l = svgEl('line', { class: 'link', x1: t.x, y1: t.y, x2: terr[n].x, y2: terr[n].y }, links);
      l.dataset.a = t.id; l.dataset.b = n;
    }
  }
  for (const [a, b] of MAP.wrap) {
    const A = terr[a], B = terr[b];
    const left = A.x < B.x ? A : B, right = A.x < B.x ? B : A;
    svgEl('line', { class: 'link wrap', x1: left.x, y1: left.y, x2: 0, y2: left.y - 6 }, links);
    svgEl('line', { class: 'link wrap', x1: right.x, y1: right.y, x2: MAP.width, y2: right.y + 4 }, links);
  }

  const layer = svgEl('g', {}, svg);
  for (const t of Object.values(terr)) {
    const g = svgEl('g', { class: 'terr', 'data-id': t.id }, layer);
    svgEl('polygon', { class: 'base', points: hexPoints(t.x, t.y, HEX_R + 3.5) }, g);
    const hex = svgEl('polygon', { class: 'hex', points: hexPoints(t.x, t.y, HEX_R) }, g);
    svgEl('polygon', { points: hexPoints(t.x, t.y, HEX_R), fill: 'url(#gloss)', 'pointer-events': 'none' }, g);
    const cnt = svgEl('text', { class: 'cnt', x: t.x, y: t.y + 1 }, g);
    const lbl = svgEl('text', { class: 'lbl', x: t.x, y: t.y + HEX_R + 11 }, g);
    lbl.textContent = t.name;
    const units = svgEl('g', { class: 'units', 'pointer-events': 'none' }, g);
    els[t.id] = { g, hex, cnt, lbl, units, sig: null };
    g.addEventListener('click', () => { if (dragged || longPressed) { dragged = false; longPressed = false; return; } onTerrClick(t.id); });
    g.addEventListener('mouseenter', e => { if (lastPointer !== 'touch') showTip(t.id, e); });
    g.addEventListener('pointerdown', e => beginLongPress(t.id, e));
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(ev => g.addEventListener(ev, cancelLongPress));
    g.addEventListener('mousemove', e => moveTip(e));
    g.addEventListener('mouseleave', hideTip);
  }
  fxLayer = svgEl('g', { 'pointer-events': 'none' }, svg);
}

function setView(v) {
  v.w = Math.min(MAP.width, Math.max(260, v.w));
  v.h = v.w * MAP.height / MAP.width;
  v.x = Math.min(Math.max(0, v.x), MAP.width - v.w);
  v.y = Math.min(Math.max(0, v.y), MAP.height - v.h);
  view = v;
  $('#map').setAttribute('viewBox', `${v.x.toFixed(1)} ${v.y.toFixed(1)} ${v.w.toFixed(1)} ${v.h.toFixed(1)}`);
  if (typeof positionActPop === 'function' && S) positionActPop();
}

function toSvg(cx, cy) {
  const m = $('#map').getScreenCTM();
  return m ? new DOMPoint(cx, cy).matrixTransform(m.inverse()) : { x: 0, y: 0 };
}

function zoomAt(cx, cy, f) {
  const before = toSvg(cx, cy);
  setView({ ...view, w: view.w * f });
  const after = toSvg(cx, cy);
  setView({ ...view, x: view.x + (before.x - after.x), y: view.y + (before.y - after.y) });
}

function initPanZoom() {
  const svg = $('#map');
  const ptrs = new Map();
  let pinch = 0;
  svg.addEventListener('pointerdown', e => {
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY });
    if (ptrs.size === 1) dragged = false;
    if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); }
  });
  svg.addEventListener('pointermove', e => {
    const p = ptrs.get(e.pointerId);
    if (!p || !MAP) return;
    if (ptrs.size === 1) {
      if (!dragged && Math.hypot(e.clientX - p.sx, e.clientY - p.sy) < 8) return;
      dragged = true;
      cancelLongPress();
      const k = svg.getScreenCTM().a;
      setView({ ...view, x: view.x - (e.clientX - p.x) / k, y: view.y - (e.clientY - p.y) / k });
      p.x = e.clientX; p.y = e.clientY;
    } else if (ptrs.size === 2) {
      p.x = e.clientX; p.y = e.clientY;
      const [a, b] = [...ptrs.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch) zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, pinch / d);
      pinch = d;
      dragged = true;
    }
  });
  const end = e => { ptrs.delete(e.pointerId); pinch = 0; };
  svg.addEventListener('pointerup', end);
  svg.addEventListener('pointercancel', end);
  svg.addEventListener('wheel', e => { e.preventDefault(); zoomAt(e.clientX, e.clientY, e.deltaY > 0 ? 1.18 : 1 / 1.18); }, { passive: false });
  document.addEventListener('touchstart', () => { isTouch = true; }, { passive: true });
  const c = () => { const r = svg.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
  $('#zIn').onclick = () => zoomAt(...c(), 1 / 1.35);
  $('#zOut').onclick = () => zoomAt(...c(), 1.35);
  $('#zReset').onclick = () => setView({ x: 0, y: 0, w: MAP.width, h: MAP.height });
}

/* The garrison is drawn inside the hex as a little formation: cannons and cavalry at the back,
   infantry in front (1 / 5 / 10 soldiers each). Exact numbers appear on hover / long-press. */
function drawUnits(e, id, t) {
  e.units.innerHTML = '';
  const color = pcolor(t.owner);
  if (!Spr.has(color)) { e.cnt.style.display = 'block'; return; }     // no sprites: fall back to the number
  e.cnt.style.display = 'none';
  const n = t.armies;
  const cannons = Math.floor(n / 10), horses = Math.floor((n % 10) / 5), men = n % 5;
  const back = [...Array(Math.min(cannons, 3)).fill('cannon'), ...Array(Math.min(horses, 2)).fill('gallop1')];
  const front = Array(men).fill('idle');
  const { x, y } = MAP.territories[id];
  const AVAIL = 40, K = 0.2;
  const rowWidth = (names, k) => names.reduce((sum, nm, i) => sum + Spr.size(nm).w * k * (i === names.length - 1 ? 1 : 0.62), 0);
  const drawRow = (names, baseY) => {
    if (!names.length) return;
    let k = K;
    const wid = rowWidth(names, k);
    if (wid > AVAIL) k *= AVAIL / wid;
    let cx = x - rowWidth(names, k) / 2;
    names.forEach((nm, i) => {
      const w = Spr.size(nm).w * k;
      const sp = Spr.make(e.units, nm, color, { k });
      sp.g.setAttribute('transform', `translate(${(cx + w / 2).toFixed(1)},${baseY.toFixed(1)})`);
      cx += w * 0.62;
    });
  };
  if (back.length && front.length) { drawRow(back, y - 1); drawRow(front, y + 14); }
  else drawRow(back.length ? back : front, y + 11);
}

function renderMap() {
  for (const id in els) {
    const t = T(id), e = els[id];
    e.g.style.setProperty('--oc', pcolor(t.owner));
    e.g.classList.toggle('mine', t.owner === G.seat);
    e.cnt.textContent = t.armies;
    const sig = t.armies + ':' + t.owner;
    if (e.sig !== sig) { e.sig = sig; drawUnits(e, id, t); }
    if (prevArmies[id] !== undefined && prevArmies[id] !== t.armies) {
      e.g.classList.remove('pop');
      void e.g.getBoundingClientRect();
      e.g.classList.add('pop');
    }
    prevArmies[id] = t.armies;
  }
  refreshHighlights();
}

function refreshHighlights() {
  for (const id in els) els[id].g.classList.remove('can', 'sel', 'target', 'friend');
  document.querySelectorAll('.link.hot').forEach(l => l.classList.remove('hot'));
  if (!isMyTurn() || busy || S.pendingConquest) return;
  const me = S.current;
  const mine = Object.keys(els).filter(id => T(id).owner === me);
  if (S.pending > 0 && ['draft', 'attack'].includes(S.phase)) {
    mine.forEach(id => els[id].g.classList.add('can'));
    return;
  }
  if (!sel.from) {
    mine.filter(id => T(id).armies >= 2).forEach(id => els[id].g.classList.add('can'));
    return;
  }
  els[sel.from].g.classList.add('sel');
  for (const n of MAP.territories[sel.from].neighbors) {
    els[n].g.classList.add(T(n).owner === me ? 'friend' : 'target');
  }
  if (sel.to) hotLink(sel.from, sel.to);
}

function hotLink(a, b) {
  document.querySelectorAll('.link').forEach(l => {
    if ((l.dataset.a === a && l.dataset.b === b) || (l.dataset.a === b && l.dataset.b === a)) l.classList.add('hot');
  });
}

function reachable(from) {
  const me = T(from).owner, seen = new Set([from]), q = [from];
  while (q.length) {
    const c = q.shift();
    for (const n of MAP.territories[c].neighbors) {
      if (!seen.has(n) && T(n).owner === me) { seen.add(n); q.push(n); }
    }
  }
  seen.delete(from);
  return [...seen];
}

/* -------------------------------------------------------------- tooltip */
let tipTimer = null;
let lastPointer = 'mouse', longPressed = false, pressTimer = null;
document.addEventListener('pointerdown', e => { lastPointer = e.pointerType || 'mouse'; }, true);

/* Phones: hold a finger on a territory to read its details (a short tap still acts on it). */
function beginLongPress(id, e) {
  if (e.pointerType !== 'touch') return;
  longPressed = false;
  clearTimeout(pressTimer);
  const pt = { clientX: e.clientX, clientY: e.clientY };
  pressTimer = setTimeout(() => { longPressed = true; showTip(id, pt); buzzShort(); }, 450);
}
function cancelLongPress() { clearTimeout(pressTimer); }
function buzzShort() { try { navigator.vibrate?.(25); } catch { /* ignore */ } }
function showTip(id, e) {
  if (!S) return;
  const t = T(id), m = MAP.territories[id], o = S.players[t.owner], c = MAP.continents[m.continent];
  const tip = $('#tooltip');
  tip.innerHTML = `<h4><span class="dot" style="background:${o.color};box-shadow:0 0 8px ${o.color}"></span>${esc(m.name)} <span class="tn">— ${fa(t.armies)} سرباز</span></h4>
    <div class="row"><span>قاره</span><b>${esc(c.name)} (+${fa(c.bonus)})</b></div>
    <div class="row"><span>مالک</span><b style="color:${o.color}">${esc(o.name)}</b></div>`;
  tip.classList.remove('hidden');
  moveTip(e);
  clearTimeout(tipTimer);
  if (lastPointer === 'touch') tipTimer = setTimeout(hideTip, 3200);
}
function moveTip(e) {
  const tip = $('#tooltip'), r = $('#mapWrap').getBoundingClientRect();
  let x = e.clientX - r.left + 18, y = e.clientY - r.top + 18;
  if (x + tip.offsetWidth > r.width - 8) x = e.clientX - r.left - tip.offsetWidth - 18;
  if (y + tip.offsetHeight > r.height - 8) y = e.clientY - r.top - tip.offsetHeight - 18;
  tip.style.left = Math.max(8, x) + 'px';
  tip.style.top = Math.max(8, y) + 'px';
}
function hideTip() { $('#tooltip').classList.add('hidden'); }

/* ======================================================================
   INTERACTION
   ====================================================================== */
function onTerrClick(id) {
  if (busy || !isMyTurn() || S.pendingConquest) return;
  const t = T(id), me = S.current, mine = t.owner === me;

  if (S.pending > 0 && ['draft', 'attack'].includes(S.phase)) {
    if (!mine) return toast('فقط در قلمروهای خودتان سرباز مستقر کنید.', 'err');
    return act('place', { territory: id, count: Math.min(placeAmt === 'all' ? S.pending : placeAmt, S.pending) });
  }
  const adjacent = sel.from && MAP.territories[sel.from].neighbors.includes(id);
  if (mine) {
    if (sel.from && id !== sel.from && adjacent) sel.to = id;                 // free move
    else if (t.armies >= 2 && id !== sel.from) sel = { from: id, to: null };  // pick a source
    else if (id === sel.from) sel = { from: null, to: null };
    else return toast('برای انتخاب به‌عنوان مبدأ حداقل ۲ سرباز لازم است.', 'err');
  } else if (adjacent) {
    sel.to = id;                                                              // attack
  } else if (sel.from) {
    return toast('این قلمرو مجاور قلمرو انتخاب‌شده نیست.', 'err');
  }
  refreshHighlights();
  renderDock();
}

/* ======================================================================
   PANELS / DOCK
   ====================================================================== */
function renderAll() {
  renderTop();
  renderMap();
  renderPlayers();
  renderMyPanel();
  renderLog();
  renderDock();
}

function renderTop() {
  const p = cur();
  $('#turnChip').innerHTML = `<i style="background:${p.color};color:${p.color}"></i>${esc(p.name)}${p.type === 'ai' ? ' 🤖' : ''}${isMyTurn() ? ' <small>(شما)</small>' : ''}`;
  document.querySelectorAll('#phaseBar li').forEach(li => {
    const stage = S.phase === 'draft' && S.pending > 0 ? 'draft' : 'attack';
    li.classList.toggle('active', S.phase !== 'over' && li.dataset.phase === stage);
    li.classList.toggle('done', S.phase !== 'over' && stage === 'attack' && li.dataset.phase === 'draft');
  });
  $('#topInfo').innerHTML = `دور ${fa(S.turn)} · کارت‌های بانک ${fa(S.deck)} · ${S.options.win === 'mission' ? '🎯 ماموریت' : '🌍 تسخیر جهان'}`;
}

function renderPlayers() {
  $('#playersBar').innerHTML = S.players.map(p => `
    <div class="pchip ${p.id === S.current && S.phase !== 'over' ? 'cur' : ''} ${p.alive ? '' : 'dead'}" style="--pc:${p.color}">
      <span class="dot"></span>
      <div class="pi"><b>${esc(p.name)}</b>${p.id === G.seat ? '<span class="tag me">شما</span>' : ''}${p.type === 'ai' ? `<span class="tag">AI · ${LEVELS[p.level]}</span>` : ''}
        <small>🗺 ${fa(p.territories)} · 🃏 ${fa(p.cards)}</small></div>
      <span class="big">${fa(p.armies)}</span>
    </div>`).join('');
}

/* Armies drawn as units: 1 = infantryman, 5 = cavalryman, 10 = cannon. */
function troopIcons(n, color, k = 0.36) {
  if (!Spr.has(color)) return `<span class="tk-fallback">${'🪖'.repeat(Math.min(n, 12))}${n > 12 ? '…' : ''}</span>`;
  const parts = [['cannon', Math.floor(n / 10), 10], ['gallop1', Math.floor((n % 10) / 5), 5], ['idle', n % 5, 1]];
  return parts.filter(p => p[1] > 0).map(([name, c, v]) => {
    const one = Spr.iconK(name, k, color);
    return `<span class="tk" title="${fa(c)} × ${fa(v)} سرباز">${c > 3 ? `${one}<em>×${fa(c)}</em>` : one.repeat(c)}</span>`;
  }).join('') || '<span class="tk-none">—</span>';
}

const troopLegend = color => Spr.has(color)
  ? `<div class="troop-legend">${Spr.iconK('idle', 0.2, color)} = ۱ &nbsp; ${Spr.iconK('gallop1', 0.2, color)} = ۵ &nbsp; ${Spr.iconK('cannon', 0.2, color)} = ۱۰</div>` : '';

function renderMyPanel() {
  const box = $('#myPanel');
  if (G.seat === null) {
    box.innerHTML = '<h3>🎴 پنل شما</h3><div style="color:var(--mute)">شما تماشاگر هستید.</div>';
    return;
  }
  const mp = S.players[G.seat], m = S.me;
  document.documentElement.style.setProperty('--me', mp.color);
  if (!mp.alive) {
    box.innerHTML = `<div id="meActions" class="me-actions"></div><div class="me-hero dead" style="--me:${mp.color}"><b>☠️ شما حذف شده‌اید</b><small>اکنون تماشاگر بازی هستید.</small></div>`;
    renderDock();
    return;
  }
  const delta = v => v > 0 ? `<em class="d up">▲ ${fa(v)}</em>` : v < 0 ? `<em class="d down">▼ ${fa(-v)}</em>` : '';
  const sico = (name, fallback) => (Spr.has(mp.color) && Spr.iconK(name, 0.3, mp.color)) || fallback;
  const stat = (ico, label, val, d) => `<div class="ms"><span>${ico}</span><b>${fa(val)}</b>${d === null ? '' : delta(d)}<small>${label}</small></div>`;
  const total = Object.keys(MAP.territories).length;
  const conts = Object.entries(MAP.continents).map(([ck, c]) => {
    const mem = Object.values(MAP.territories).filter(t => t.continent === ck);
    const mine = mem.filter(t => T(t.id).owner === G.seat).length;
    const full = S.continentOwners[ck] === G.seat;
    return `<div class="mc-row ${full ? 'full' : ''}"><span>${full ? '👑 ' : ''}${esc(c.name)}</span><div class="mc-bar"><i style="width:${(mine / mem.length * 100).toFixed(0)}%"></i></div><b>${fa(mine)}/${fa(mem.length)}</b></div>`;
  }).join('');
  const st = (m && m.stats) || {};
  const chips = `<span title="سربازان دشمن که نابود کرده‌اید">☠️ ${fa(st.killed || 0)}</span><span title="سربازان از دست‌رفتهٔ شما">🩸 ${fa(st.lost || 0)}</span><span title="قلمروهایی که فتح کرده‌اید">🏴 ${fa(st.conquered || 0)}</span><span title="قلمروهایی که از دست داده‌اید">💔 ${fa(st.lostLand || 0)}</span>`;
  let html = `<div id="meActions" class="me-actions"></div>
  <div class="me-hero" style="--me:${mp.color}">
    <div class="me-head"><i class="dot"></i><b>${esc(mp.name)}</b><small>پنل فرماندهی شما</small></div>
    <div class="me-stats">${stat(sico('flagplanted', '🗺'), 'قلمرو از ' + fa(total), mp.territories, base ? mp.territories - base.t : 0)}${stat(sico('idle', '🪖'), 'سرباز', mp.armies, base ? mp.armies - base.a : 0)}${stat('🃏', 'کارت', m ? m.cards.length : 0, null)}</div>
    ${base ? `<div class="me-since">تغییرات ${base.label}</div>` : ''}
    <div class="me-troops" title="سپاه شما">${troopIcons(mp.armies, mp.color, 0.3)}</div>
    <div class="me-conts">${conts}</div>
    <div class="me-chips">${chips}</div>
  </div>`;
  if (m) {
    const stars = S.options.cards === 'stars';
    html += `<div style="margin-top:10px;color:var(--mute);font-size:12.5px">${stars ? `ستاره‌ها: ${fa(m.stars)}/${fa(S.options.starThreshold)}` : `پاداش مبادلهٔ بعدی: ${fa(S.nextTrade)}`}</div>
      <div class="hand">${m.mission ? missionThumb() : ''}${m.cards.map(c => cardHtml(c)).join('') || (m.mission ? '' : '<span style="color:var(--mute);font-size:12px">کارتی ندارید.</span>')}</div>
      ${m.mission ? '<div class="move-hint" style="margin-top:6px">برای دیدن ماموریت یا بزرگ‌کردن کارت‌ها روی آن‌ها بزنید.</div>' : ''}
      <button class="btn ${m.mustTrade ? 'danger' : ''}" id="tradeBtn" style="width:100%;margin-top:8px" ${m.cards.length ? '' : 'disabled'}>🃏 مبادلهٔ کارت‌ها${m.mustTrade ? ' (الزامی)' : ''}</button>`;
  }
  box.innerHTML = html;
  box.querySelectorAll('.hand .tcard').forEach((el, k) => { el.onclick = () => showCardViewer(k); });
  const tb = $('#tradeBtn');
  if (tb) tb.onclick = () => { if (!isMyTurn()) return toast('مبادلهٔ کارت فقط در نوبت خودتان ممکن است.', 'err'); showCards(); };
  renderDock();
}

const cardArt = {};
['infantry', 'cavalry', 'artillery', 'wild', 'mission'].forEach(k => {
  const im = new Image();
  im.onload = () => { cardArt[k] = true; if (S && G) renderMyPanel(); };
  im.src = `assets/img/cards/${k}.jpg`;
});

function missionThumb() {
  const art = cardArt.mission ? '<img class="art" src="assets/img/cards/mission.jpg" alt="">' : '';
  return `<div class="tcard mission-card">${art}<div class="stars">🎯</div>${art ? '<div></div>' : '<div class="sym">📜</div>'}<div class="tn">ماموریت مخفی</div></div>`;
}

function cardHtml(c) {
  const art = cardArt[c.symbol] ? `<img class="art" src="assets/img/cards/${c.symbol}.jpg" alt="">` : '';
  return `<div class="tcard ${c.symbol === 'wild' ? 'wild' : ''}" data-id="${c.id}">${art}
    <div class="stars">${'★'.repeat(c.stars)}</div>${art ? '<div></div>' : `<div class="sym">${SYM[c.symbol]}</div>`}
    <div class="tn">${c.territory ? esc(tname(c.territory)) : SYMN.wild}</div></div>`;
}

/* Full-size card carousel: click a card to enlarge it, then flip through the hand (buttons, arrow keys or swipe). */
function showCardViewer(start = 0) {
  const cards = S.me ? [...(S.me.mission ? [{ mission: S.me.mission }] : []), ...S.me.cards] : [];
  if (!cards.length) return;
  let i = Math.min(start, cards.length - 1);
  const render = root => {
    Sfx.play('card');
    const c = cards[i];
    if (c.mission) {
      root.querySelector('.viewer-stage').innerHTML = `
        <button class="vnav" id="vPrev" ${i === 0 ? 'disabled' : ''} aria-label="قبلی">‹</button>
        <div class="vcard mission">
          ${cardArt.mission ? '<img class="art" src="assets/img/cards/mission.jpg" alt="">' : ''}
          <div class="vmission"><small>🎯 ماموریت مخفی شما</small>${esc(c.mission)}</div>
        </div>
        <button class="vnav" id="vNext" ${i === cards.length - 1 ? 'disabled' : ''} aria-label="بعدی">›</button>`;
      root.querySelector('.vdots').innerHTML = cards.map((_, k) => `<i class="${k === i ? 'on' : ''}"></i>`).join('');
      root.querySelector('#vPrev').onclick = () => { i--; render(root); };
      root.querySelector('#vNext').onclick = () => { i++; render(root); };
      return;
    }
    const cont = c.territory ? MAP.continents[MAP.territories[c.territory].continent].name : '';
    root.querySelector('.viewer-stage').innerHTML = `
      <button class="vnav" id="vPrev" ${i === 0 ? 'disabled' : ''} aria-label="قبلی">‹</button>
      <div class="vcard ${c.symbol === 'wild' ? 'wild' : ''}">
        ${cardArt[c.symbol] ? `<img class="art" src="assets/img/cards/${c.symbol}.jpg" alt="">` : ''}
        <div class="vtop">${'★'.repeat(c.stars)}</div>
        ${cardArt[c.symbol] ? "<div></div>" : `<div class="vsym">${SYM[c.symbol]}</div>`}
        <div class="vbot">${c.territory ? esc(tname(c.territory)) : 'جوکر'}<small>${esc(SYMN[c.symbol])}${cont ? ' · ' + esc(cont) : ''}</small></div>
      </div>
      <button class="vnav" id="vNext" ${i === cards.length - 1 ? 'disabled' : ''} aria-label="بعدی">›</button>`;
    root.querySelector('.vdots').innerHTML = cards.map((_, k) => `<i class="${k === i ? 'on' : ''}"></i>`).join('');
    root.querySelector('#vPrev').onclick = () => { i--; render(root); };
    root.querySelector('#vNext').onclick = () => { i++; render(root); };
  };
  showModal(`<div class="viewer"><h2>🎴 کارت‌های شما</h2>
    <div class="viewer-stage"></div><div class="vdots"></div>
    <p style="margin:4px 0">برای ورق زدن از دکمه‌ها، کلیدهای جهت‌دار یا کشیدن انگشت استفاده کنید.</p>
    <div class="actions" style="justify-content:center"><button class="btn" id="vClose">بستن</button></div></div>`, root => {
    render(root);
    $('#vClose', root).onclick = closeModal;
    let x0 = null;
    const stage = root.querySelector('.viewer-stage');
    stage.onpointerdown = e => { x0 = e.clientX; };
    stage.onpointerup = e => {
      if (x0 === null) return;
      const dx = e.clientX - x0; x0 = null;
      if (dx < -40 && i < cards.length - 1) { i++; render(root); } else if (dx > 40 && i > 0) { i--; render(root); }
    };
    viewerKey = ev => {
      if (ev.key === 'ArrowRight' && i < cards.length - 1) { i++; render(root); }
      if (ev.key === 'ArrowLeft' && i > 0) { i--; render(root); }
      if (ev.key === 'Escape') closeModal();
    };
  });
}
let viewerKey = null;
document.addEventListener('keydown', e => { if (viewerKey && !$('#modal').classList.contains('hidden')) viewerKey(e); });

function renderLog() {
  const box = $('#logList');
  const keys = S.log.map(e => e.t + '|' + e.m);
  const idx = lastLogKey ? keys.lastIndexOf(lastLogKey) : -1;
  const myName = G.seat !== null ? '«' + S.players[G.seat].name + '»' : null;
  box.innerHTML = S.log.map((e, i) => `<div class="${lastLogKey && i > idx ? 'new' : ''} ${myName && (e.p === G.seat || e.m.includes(myName)) ? 'mine' : ''}"><i style="background:${e.p !== null ? pcolor(e.p) : '#8fa2c4'}"></i>${esc(e.m)}</div>`).join('');
  lastLogKey = keys[keys.length - 1] || '';
  box.scrollTop = box.scrollHeight;
}

function renderDock() {
  const d = $('#meActions');
  if (!S) return;
  renderActPop();
  if (!d) return;
  if (S.phase === 'over') {
    d.innerHTML = '<div class="msg">🏁 بازی به پایان رسید.</div>';
    d.append(btn('بازگشت به منو', 'btn primary', leaveToLobby));
    return;
  }
  if (!isMyTurn()) {
    const p = cur();
    d.innerHTML = `<div class="msg"><span class="spinner"></span>${p.type === 'ai' ? '🤖 ' : ''}<b style="color:${p.color}">${esc(p.name)}</b> ${p.type === 'ai' ? 'در حال بازی است…' : 'در حال بازی است؛ منتظر بمانید…'}</div>`;
    return;
  }
  const dis = busy ? 'disabled' : '';
  const amtChips = `<div class="grp">${[1, 5, 10, 'all'].map(a => `<button class="btn sm ${placeAmt === a ? 'on' : ''}" data-amt="${a}">${a === 'all' ? 'همه' : '×' + a}</button>`).join('')}</div>`;
  const cardsBtn = '';   // trading lives next to the cards in the command panel
  let html = '';
  const mustTrade = S.me && S.me.mustTrade;
  const hint = '<div class="move-hint">هر چند بار و به هر ترتیبی: جابجایی ← حمله ← جابجایی ← حمله …</div>';

  if (S.pending > 0 && ['draft', 'attack'].includes(S.phase)) {
    html = `<div class="msg">📥 <b>${fa(S.pending)}</b> سرباز برای استقرار دارید — روی قلمروهای خودتان بزنید.</div>
      <div class="troops">${troopIcons(S.pending, S.players[S.current].color, 0.5)}</div>${troopLegend(S.players[S.current].color)}${amtChips}${cardsBtn}`;
  } else if (mustTrade) {
    html = `<div class="msg">⚠️ کارت‌های شما زیاد است؛ ابتدا مبادله کنید.</div>${cardsBtn}`;
  } else if (S.pendingConquest) {
    html = '<div class="msg">سربازان را به قلمرو فتح‌شده منتقل کنید.</div>';
  } else if (sel.from && sel.to) {
    const move = T(sel.to).owner === S.current;
    html = `<div class="msg">${move ? `${moveIcon()} تعداد سرباز را در پنجرهٔ روی نقشه انتخاب کنید.` : '⚔️ نوع حمله را در پنجرهٔ روی نقشه انتخاب کنید.'}</div>
      <button class="btn good" data-do="end_turn" ${dis}>پایان نوبت</button>`;
  } else {
    html = `<div class="msg">${sel.from
      ? 'دشمنِ مجاور (حاشیهٔ قرمز) را برای حمله، یا قلمرو خودیِ مجاور (حاشیهٔ سبز) را برای جابجایی انتخاب کنید.'
      : 'یک قلمرو خودی با حداقل ۲ سرباز انتخاب کنید.'}${hint}</div>${cardsBtn}
      <button class="btn good" data-do="end_turn" ${dis}>پایان نوبت</button>`;
  }
  d.innerHTML = html;
  d.querySelectorAll('[data-amt]').forEach(b => b.onclick = () => { placeAmt = b.dataset.amt === 'all' ? 'all' : +b.dataset.amt; renderDock(); });
  d.querySelectorAll('[data-dice]').forEach(b => b.onclick = () => act('attack', { from: sel.from, to: sel.to, dice: +b.dataset.dice }));
  d.querySelectorAll('[data-do]').forEach(b => b.onclick = () => dockAction(b.dataset.do));
}

/* Small window next to the clicked neighbour: attack options for an enemy, move options for my own territory. */
/* cavalry rider from the sprite sheet marks "move troops" */
function moveIcon() {
  const c = S && S.players[S.current].color;
  return (Spr.ready && c && Spr.icon('gallop1', 26, c)) || '🐎';
}

function renderActPop() {
  const pop = $('#actPop');
  const open = S && isMyTurn() && sel.from && sel.to && !S.pendingConquest
    && !(S.pending > 0 && ['draft', 'attack'].includes(S.phase)) && !(S.me && S.me.mustTrade);
  if (!open) { pop.classList.add('hidden'); return; }
  const dis = busy ? 'disabled' : '';
  const a = T(sel.from).armies, to = T(sel.to);
  const mine = to.owner === S.current;
  let body;
  if (mine) {
    const mx = a - 1;
    body = `<div class="ap-title">${moveIcon()} جابجایی به <b>${esc(tname(sel.to))}</b></div>
      <div class="ap-sub">از ${esc(tname(sel.from))} (${fa(a)}) ← ${fa(to.armies)} سرباز در مقصد</div>
      <div class="ap-row"><b id="pcount">${fa(mx)}</b><input type="range" id="pslide" min="1" max="${mx}" value="${mx}"></div>
      <button class="btn primary" data-do="move" ${dis}>انتقال</button>`;
  } else {
    const dm = Math.min(3, a - 1);
    body = `<div class="ap-title">⚔️ حمله به <b style="color:${pcolor(to.owner)}">${esc(tname(sel.to))}</b></div>
      <div class="ap-sub">${fa(a)} سرباز در ${esc(tname(sel.from))} ← ${fa(to.armies)} مدافع (${esc(S.players[to.owner].name)})</div>
      <div class="ap-btns">${Array.from({ length: dm }, (_, i) => `<button class="btn danger" data-dice="${i + 1}" ${dis}>🎲 ${fa(i + 1)}</button>`).join('')}</div>
      <button class="btn" data-do="blitz" ${dis}>🔥 حملهٔ پیوسته</button>`;
  }
  pop.innerHTML = `<button class="ap-x" aria-label="بستن">×</button>${body}`;
  pop.classList.remove('hidden');
  pop.querySelector('.ap-x').onclick = () => { sel.to = null; refreshHighlights(); renderDock(); };
  pop.querySelectorAll('[data-dice]').forEach(b => b.onclick = () => act('attack', { from: sel.from, to: sel.to, dice: +b.dataset.dice }));
  pop.querySelectorAll('[data-do]').forEach(b => b.onclick = () => dockAction(b.dataset.do));
  const sl = $('#pslide');
  if (sl) sl.oninput = () => { $('#pcount').textContent = fa(sl.value); };
  positionActPop();
}

function positionActPop() {
  const pop = $('#actPop');
  if (pop.classList.contains('hidden') || !sel.to || !els[sel.to]) return;
  const wrap = $('#mapWrap').getBoundingClientRect(), t = els[sel.to].hex.getBoundingClientRect();
  const cx = t.left + t.width / 2 - wrap.left, cy = t.top + t.height / 2 - wrap.top;
  const w = pop.offsetWidth, h = pop.offsetHeight;
  let x = cx + t.width / 2 + 14;
  if (x + w > wrap.width - 8) x = cx - t.width / 2 - 14 - w;
  pop.style.left = Math.max(8, Math.min(x, wrap.width - w - 8)) + 'px';
  pop.style.top = Math.max(8, Math.min(cy - h / 2, wrap.height - h - 8)) + 'px';
}

function dockAction(a) {
  switch (a) {
    case 'cards': return showCards();
    case 'end_turn':
      sel = { from: null, to: null };
      return act(a);
    case 'blitz': return act('attack', { from: sel.from, to: sel.to, dice: 3, blitz: true });
    case 'move': return act('move', { from: sel.from, to: sel.to, count: +$('#pslide').value });
    case 'clear': sel = { from: null, to: null }; refreshHighlights(); return renderDock();
  }
}

/* ======================================================================
   MODALS
   ====================================================================== */
function showModal(html, setup) {
  viewerKey = null;
  const m = $('#modal');
  $('#modalCard').innerHTML = html;
  m.classList.remove('hidden');
  if (setup) setup(m);
}
function closeModal() { $('#modal').classList.add('hidden'); viewerKey = null; }

let lastTradePrompt = '';
function showTradePrompt() {
  const m = S.me, stars = S.options.cards === 'stars';
  const gain = stars ? `سرباز به‌تعداد ستاره‌ها (الان ${fa(m.stars)} ستاره دارید)` : `<b>${fa(S.nextTrade)}</b> سرباز (و ۲ سرباز جایزه اگر قلمرو یکی از کارت‌ها را دارید)`;
  Sfx.play('card');
  showModal(`<div class="trade-prompt"><button class="ap-x" id="tpX" aria-label="بستن">×</button>
    <div class="tp-ico">${(Spr.ready && Spr.icon('ic_scroll', 70)) || '🃏'}</div>
    <h2>نوبت شماست — می‌توانید کارت‌ها را مبادله کنید!</h2>
    <p>${m.mustTrade ? '⚠️ کارت‌های شما زیاد است و <b>باید</b> مبادله کنید. ' : ''}با مبادله ${gain} می‌گیرید.</p>
    <div class="actions" style="justify-content:center"><button class="btn primary" id="tpGo">🃏 مبادلهٔ کارت‌ها</button></div></div>`, root => {
    $('#tpX', root).onclick = closeModal;
    $('#tpGo', root).onclick = () => { closeModal(); showCards(); };
  });
}

function showOccupy() {
  const pc = S.pendingConquest;
  const max = Math.min(pc.max, T(pc.from).armies - 1);
  showModal(`<h2>🏴 ${esc(tname(pc.to))} فتح شد!</h2>
    <p>چند سرباز دیگر از «${esc(tname(pc.from))}» به قلمرو جدید منتقل شود؟ (حداقل سربازان لازم قبلاً منتقل شده‌اند.)</p>
    <div class="big-num" id="occNum">${fa(max)}</div>
    <input type="range" id="occSlide" min="0" max="${max}" value="${max}">
    <div class="actions"><button class="btn primary" id="occOk">تأیید</button></div>`, m => {
    const sl = $('#occSlide', m);
    sl.oninput = () => { $('#occNum', m).textContent = fa(sl.value); };
    $('#occOk', m).onclick = () => { const c = +sl.value; closeModal(); act('occupy', { count: c }); };
  });
}

function validSet(cs) {
  if (cs.length !== 3) return false;
  const nw = cs.filter(c => c.symbol !== 'wild').map(c => c.symbol);
  const d = new Set(nw).size;
  return d === 1 || d === nw.length;
}

function showCards() {
  const m = S.me;
  if (!m) return;
  const stars = S.options.cards === 'stars';
  const picked = new Set();
  const hint = stars
    ? `کارت‌هایی را انتخاب کنید که مجموع ستاره‌هایشان حداقل ${fa(S.options.starThreshold)} باشد؛ به‌تعداد ستاره‌ها سرباز می‌گیرید.`
    : `سه کارت هم‌نماد، سه نمادِ متفاوت، یا ترکیب با جوکر. پاداش این مبادله: <b>${fa(S.nextTrade)}</b> سرباز (+۲ سرباز جایزه اگر قلمرو یکی از کارت‌ها را دارید).`;
  showModal(`<h2>🃏 مبادلهٔ کارت‌ها</h2><p>${hint}</p>
    <div class="cards-grid">${m.cards.map(c => cardHtml(c)).join('') || '<span style="color:var(--mute)">کارتی ندارید.</span>'}</div>
    <div class="center" id="cardSum" style="color:var(--mute)"></div>
    <div class="actions"><button class="btn" id="cView">🔍 نمایش بزرگ</button><button class="btn" id="cAuto">انتخاب خودکار</button><button class="btn primary" id="cOk" disabled>مبادله</button><button class="btn" id="cClose">${m.mustTrade ? 'بعداً' : 'بستن'}</button></div>`, root => {
    const cards = m.cards;
    const update = () => {
      const chosen = cards.filter(c => picked.has(c.id));
      const sum = chosen.reduce((s, c) => s + c.stars, 0);
      root.querySelectorAll('.tcard').forEach(e => e.classList.toggle('sel', picked.has(+e.dataset.id)));
      $('#cOk', root).disabled = !(stars ? sum >= S.options.starThreshold : validSet(chosen));
      $('#cardSum', root).textContent = stars ? `ستاره‌های انتخاب‌شده: ${fa(sum)}` : `${fa(chosen.length)} کارت انتخاب شده`;
    };
    root.querySelectorAll('.tcard').forEach(e => e.onclick = () => {
      const id = +e.dataset.id;
      picked.has(id) ? picked.delete(id) : picked.add(id);
      update();
    });
    $('#cAuto', root).onclick = () => {
      picked.clear();
      if (stars) {
        let s = 0;
        [...cards].sort((a, b) => b.stars - a.stars).forEach(c => { if (s < S.options.starThreshold) { picked.add(c.id); s += c.stars; } });
      } else {
        outer: for (let i = 0; i < cards.length; i++) for (let j = i + 1; j < cards.length; j++) for (let k = j + 1; k < cards.length; k++) {
          if (validSet([cards[i], cards[j], cards[k]])) { [i, j, k].forEach(x => picked.add(cards[x].id)); break outer; }
        }
      }
      update();
    };
    $('#cOk', root).onclick = () => { closeModal(); act('trade', { cards: [...picked] }); };
    $('#cClose', root).onclick = closeModal;
    $('#cView', root).onclick = () => showCardViewer(S.me.mission ? 1 : 0);
    update();
  });
}

function showVictory() {
  if ($('#confetti').dataset.done === S.id) return;
  if (!(window.Net && Net.isRemote(G.id))) {      // only the host counts a finished game
    const why = ([...S.log].reverse().find(e => e.m.includes('🏆')) || { m: '' }).m;
    stat('game-over-' + (why.includes('نابود') ? 'last' : why.includes('جهان') ? 'world' : 'mission'));
  }
  Sfx.play(S.winner === G.seat ? 'victory' : 'defeat');
  const w = S.players[S.winner];
  const missions = S.options.win === 'mission'
    ? '<div class="mission-list">' + S.players.map(p => `<div><b style="color:${p.color}">${esc(p.name)}</b>: ${esc(p.mission || '—')}</div>`).join('') + '</div>' : '';
  const last = [...S.log].reverse().find(e => e.m.includes('🏆'));
  showModal(`<div class="center"><div style="font-size:60px">${(Spr.ready && Spr.icon('ic_trophy', 84)) || '🏆'}</div>
    <div class="win-title" style="color:${w.color}">${esc(w.name)} برنده شد!</div>
    <p>${last ? esc(last.m) : ''}</p>${missions}</div>
    <div class="actions" style="justify-content:center"><button class="btn good" id="vRep">📊 گزارش کامل</button><button class="btn primary" id="vNew">منوی اصلی</button><button class="btn" id="vView">مشاهدهٔ نقشه</button></div>`, m => {
    $('#vRep', m).onclick = () => { closeModal(); showReport(S.id); };
    $('#vNew', m).onclick = () => { closeModal(); leaveToLobby(); };
    $('#vView', m).onclick = closeModal;
  });
  const c = $('#confetti');
  c.dataset.done = S.id;
  c.classList.remove('hidden');
  c.innerHTML = '';
  for (let i = 0; i < 110; i++) {
    const p = document.createElement('i');
    p.style.cssText = `left:${Math.random() * 100}%;background:${PALETTE[i % 8]};animation-duration:${2.5 + Math.random() * 3}s;animation-delay:${Math.random() * 1.5}s`;
    c.appendChild(p);
  }
  setTimeout(() => c.classList.add('hidden'), 8000);
}

/* ======================================================================
   EVENT ANIMATION
   ====================================================================== */
const pos = id => ({ x: MAP.territories[id].x, y: MAP.territories[id].y });
/* Alaska and Kamchatka touch across the map edge: an assault between them must enter from the edge next to
   the territory being attacked, so the fighting happens there and not in the middle of the map. */
const isWrap = (a, b) => MAP.wrap.some(w => w.includes(a) && w.includes(b));
function startPoint(from, to) {
  if (!isWrap(from, to)) return pos(from);
  const b = pos(to), left = b.x < MAP.width / 2;
  return { x: left ? -14 : MAP.width + 14, y: b.y + (left ? -6 : 4) };
}

const seatPitch = pid => 0.85 + 0.08 * pid;   // every player's troops sound slightly different

function flash(kind) {
  const f = $('#fxFlash');
  f.className = '';
  void f.offsetWidth;
  f.className = 'f-' + kind;
}

/* Emoji -> illustrated icon when the sprite atlas is available. */
function cardIcon(emoji) {
  const map = { '⚠️': 'ic_swords', '🏴': 'ic_crown', '💔': 'ic_shield', '☠️': 'ic_skull', '💀': 'ic_skull' };
  return (Spr.ready && map[emoji] && Spr.icon(map[emoji], 58)) || emoji;
}

function personalCard(icon, title, sub, kind, ms = 2200) {
  const c = $('#fxCard');
  c.className = 'k-' + kind;
  c.innerHTML = `<div class="fc-ico">${cardIcon(icon)}</div><div><b>${esc(title)}</b><small>${esc(sub)}</small></div>`;
  clearTimeout(personalCard.t);
  personalCard.t = setTimeout(() => c.classList.add('hidden'), ms);
}

function pulsePanel(cls) {
  const p = $('#myPanel');
  p.classList.remove('hurt', 'cheer');
  void p.offsetWidth;
  p.classList.add(cls);
  setTimeout(() => p.classList.remove(cls), 1100);
}

function shakeScreen() {
  const g = $('#game');
  g.classList.remove('shaking');
  void g.offsetWidth;
  g.classList.add('shaking');
  setTimeout(() => g.classList.remove('shaking'), 520);
}

function grief() {
  const m = $('#mapWrap');
  m.classList.add('grief');
  setTimeout(() => m.classList.remove('grief'), 2400);
}

function hurt(text, terr, light) {
  pulsePanel('hurt');
  flash(light ? 'hitl' : 'hit');
  shakeScreen();
  floatText(terr, text + ' 💀', '#ff4d6d');
  buzz();
}

function cheer(text, terr) {
  pulsePanel('cheer');
  floatText(terr, text, '#fbbf24');
}

function alarmRing(id) {
  ring(id, '#ff4d6d');
  setTimeout(() => ring(id, '#ff4d6d'), 380);
}

async function playEvents(events, newState) {
  for (const ev of events) {
    switch (ev.type) {
      case 'battle': await playBattle(ev); break;
      case 'conquer': {
        const c = pcolor(ev.player);
        const iWon = ev.player === G.seat, iLost = ev.prev === G.seat;
        Sfx.play('march', { pitch: seatPitch(ev.player) });
        const sq = await march(ev.from, ev.territory, c, ev.count, { dur: 650, label: ev.count });
        ring(ev.territory, c);
        plantFlag(ev.territory, c);
        if (iWon) {
          Sfx.play('fanfare');
          flash('win');
          cheer('🏴 +۱', ev.territory);
          personalCard('🏴', `${tname(ev.territory)} فتح شد!`, `قلمرو جدید به نام شما ثبت شد؛ ${fa(ev.count)} سرباز وارد آن شدند`, 'won', 2400);
        } else if (iLost) {
          Sfx.play('grief');
          flash('lost');
          grief();
          pulsePanel('hurt');
          buzz();
          personalCard('💔', `${tname(ev.territory)} را از دست دادید`, `«${S.players[ev.player].name}» پرچمش را روی خاک شما برافراشت`, 'lost', 3000);
        } else {
          Sfx.play('flag', { pitch: seatPitch(ev.player) });
        }
        await sleep(iLost ? 900 : 350);
        sq.gs.forEach(g => g.remove());
        break;
      }
      case 'move': {
        Sfx.play('march', { pitch: seatPitch(ev.player) });
        const sq = await march(ev.from, ev.to, pcolor(ev.player), ev.count, { dur: 700, label: ev.count });
        await sleep(150);
        fadeOut(sq.gs, 250);
        break;
      }
      case 'place':
        Sfx.play('place', { pitch: seatPitch(ev.player) });
        floatText(ev.territory, '+' + ev.count, pcolor(ev.player));
        dropIn(ev.territory, pcolor(ev.player), ev.count);
        await sleep(S.players[ev.player].type === 'ai' ? 220 : 120);
        break;
      case 'trade': if (ev.player === G.seat) { Sfx.play('coin'); toast(`مبادلهٔ کارت: +${fa(ev.reward)} سرباز`, 'ok'); } break;
      case 'card': if (ev.player === G.seat) { Sfx.play('card'); toast('🃏 یک کارت جدید دریافت کردید.', 'ok'); } break;
      case 'eliminated':
        if (ev.player === G.seat) {
          Sfx.play('defeat');
          flash('lost');
          grief();
          personalCard('☠️', 'شما حذف شدید', 'همهٔ قلمروهایتان را از دست دادید؛ می‌توانید بازی را تماشا کنید', 'dead', 4500);
        } else if (ev.by === G.seat) {
          Sfx.play('kill');
          flash('win');
          personalCard('💀', `«${S.players[ev.player].name}» نابود شد`, 'همهٔ سربازان و قلمروهایش به شما رسید؛ یک کارت جایزه می‌گیرید', 'won', 3200);
        } else {
          Sfx.play('boom', { vol: 0.5 });
        }
        banner(`${esc(S.players[ev.player].name)} حذف شد!`, `به دست ${esc(S.players[ev.by].name)}`, pcolor(ev.player));
        await sleep(1200);
        break;
      case 'turn': {
        const p = newState.players[ev.player];
        banner(ev.player === G.seat ? 'نوبت شماست!' : `نوبت ${esc(p.name)}`, `دور ${fa(ev.turn)}`, p.color);
        if (ev.player === G.seat) { Sfx.play('bell'); buzz(); missionShown = false; } else Sfx.play('tick');
        await sleep(p.type === 'ai' ? 700 : 450);
        break;
      }
    }
  }
}

function buzz() { try { navigator.vibrate?.([120, 60, 120]); } catch { /* ignore */ } }

async function playBattle(ev) {
  const token = ++diceToken;
  const ac = pcolor(ev.attacker), dc = pcolor(ev.defender);
  const box = $('#diceBox');
  box.classList.add('hidden');
  const iAmDef = ev.defender === G.seat, iAmAtt = ev.attacker === G.seat;
  Sfx.play('march', { pitch: seatPitch(ev.attacker) });
  if (iAmDef) {
    Sfx.play('alarm');
    alarmRing(ev.to);
    flash('warn');
    personalCard('⚠️', `به ${tname(ev.to)} حمله شد!`, `«${S.players[ev.attacker].name}» با ${fa(ev.att.length)} تاس می‌آید`, 'warn', 1700);
  }

  // defenders stand ready (facing the attackers); a cannon is brought up for bigger assaults
  const fp = startPoint(ev.from, ev.to), tp = pos(ev.to);
  const lossAt = isWrap(ev.from, ev.to) ? ev.to : ev.from;   // where the attackers' casualties are shown
  const dir = tp.x >= fp.x ? 1 : -1;
  const defs = ev.def.map((_, i) => {
    const g = soldierG(dc, null, { frame: 'idle', flip: -dir });
    const x = tp.x + (i ? 17 : -17), y = tp.y + 12;
    g.style.transform = `translate(${x}px,${y}px)`;
    g.animate([{ transform: `translate(${x}px,${y}px) scale(0)` }, { transform: `translate(${x}px,${y}px) scale(1)` }], { duration: 350, easing: 'ease-out' });
    return g;
  });
  const cannon = Spr.ready && (ev.att.length >= 2 || ev.rounds > 1) ? makeCannon(ev.from, ev.to, ac) : null;
  const sq = await march(ev.from, ev.to, ac, ev.att.length, { stop: .55, dur: 650 });
  burst((sq.x + tp.x) / 2, (sq.y + tp.y) / 2 - 8);
  Sfx.play('clash', { pitch: seatPitch(ev.attacker) });
  sq.gs.forEach(g => g.spr && g.spr.cycle(['charge', 'slash'], 150));
  defs.forEach((g, i) => g.spr && g.spr.cycle(i % 2 ? ['kneel', 'fire'] : ['fire', 'kneel'], 210));

  const sideHtml = (label, n, cls, color) => `<div class="dice-side"><span style="color:${color}">${label}</span><div class="row">${Array.from({ length: n }, () => `<div class="die ${cls} rolling">${'<i></i>'.repeat(9)}</div>`).join('')}</div></div>`;
  box.innerHTML = sideHtml(esc(S.players[ev.attacker].name) + ' ⚔️', ev.att.length, 'att', ac) +
    '<div><div class="vs">VS</div></div>' + sideHtml('🛡 ' + esc(S.players[ev.defender].name), ev.def.length, '', dc) +
    '<div class="dsum" id="dsum"></div>';
  box.classList.remove('hidden');
  const dice = [...box.querySelectorAll('.die')];
  const setFace = (d, v) => d.querySelectorAll('i').forEach((p, i) => p.classList.toggle('on', PIPS[v].includes(i)));
  Sfx.play('dice');
  const iv = setInterval(() => dice.forEach(d => setFace(d, 1 + Math.floor(Math.random() * 6))), 75);
  const clash = setInterval(() => { burst(sq.x + (tp.x - sq.x) * (.3 + Math.random() * .4), sq.y + (tp.y - sq.y) * .4 - 6 - Math.random() * 14); Sfx.play('clash', { vol: 0.5, pitch: 1.1 }); }, 330);
  await sleep(850);
  clearInterval(iv);
  clearInterval(clash);
  const [ad, dd] = [dice.slice(0, ev.att.length), dice.slice(ev.att.length)];
  ev.att.forEach((v, i) => { setFace(ad[i], v); ad[i].classList.remove('rolling'); });
  ev.def.forEach((v, i) => { setFace(dd[i], v); dd[i].classList.remove('rolling'); });
  for (let i = 0; i < Math.min(ev.att.length, ev.def.length); i++) {
    (ev.att[i] > ev.def[i] ? dd[i] : ad[i]).classList.add('lose');
    (ev.att[i] > ev.def[i] ? ad[i] : dd[i]).classList.add('win');
  }
  $('#dsum', box).innerHTML = `${ev.rounds > 1 ? fa(ev.rounds) + ' دور · ' : ''}تلفات مهاجم <b style="color:var(--bad)">${fa(ev.aLoss)}</b> · مدافع <b style="color:var(--good)">${fa(ev.dLoss)}</b>`;

  // let the player read the dice before anything happens to the soldiers
  sq.gs.concat(defs).forEach(g => { if (g.spr) { g.spr.stop(); g.spr.set('idle'); } });
  await sleep(1300);

  // the cannon fires and the ball lands
  if (cannon) await cannon.fire(tp, ev.dLoss > 0 || ev.conquered);

  // casualties: what it feels like depends on whose soldiers they are
  if (ev.dLoss > 0) {
    if (iAmDef) { Sfx.play('hitMe'); hurt(`−${ev.dLoss}`, ev.to); }
    else if (iAmAtt) { Sfx.play('hitEnemy'); cheer(`☠️ ${fa(ev.dLoss)}`, ev.to); }
    else Sfx.play('boom', { vol: 0.55 });
  }
  if (ev.aLoss > 0) {
    if (iAmAtt) { Sfx.after(180, 'lose1'); hurt(`−${ev.aLoss}`, lossAt, true); }
    else for (let k = 0; k < Math.min(ev.aLoss, 3); k++) Sfx.after(k * 170, 'lose1', { pitch: 1 + k * 0.12 });
  }
  // casualties fall, the rest hold their ground
  sq.gs.slice(0, ev.aLoss).forEach(fall);
  defs.slice(0, ev.conquered ? defs.length : ev.dLoss).forEach(fall);
  if (ev.dLoss > 0 || ev.conquered) boomAt(tp.x, tp.y - 6, ev.conquered || ev.dLoss > 1); else puffAt(tp.x, tp.y + 4);
  if (ev.aLoss > 0) hitSpark(sq.x, sq.y - 14);
  const dg = els[ev.to].g;
  dg.classList.remove('shake');
  void dg.getBoundingClientRect();
  dg.classList.add('shake');
  floatText(ev.to, '−' + ev.dLoss, '#fb7185');
  if (ev.aLoss) floatText(lossAt, '−' + ev.aLoss, '#fbbf24');
  await sleep(ev.conquered ? 900 : 1100);
  fadeOut([...sq.gs, ...defs, ...(cannon ? [cannon.g] : [])], 350);
  setTimeout(() => { if (token === diceToken) box.classList.add('hidden'); }, 2400);
}

function ring(id, color) {
  const p = pos(id);
  const c = svgEl('circle', { class: 'ring', cx: p.x, cy: p.y, r: 26, stroke: color }, fxLayer);
  setTimeout(() => c.remove(), 1050);
}

function floatText(id, text, color) {
  const p = pos(id);
  const t = svgEl('text', { class: 'float', x: p.x, y: p.y - 30, fill: color }, fxLayer);
  t.textContent = text;
  setTimeout(() => t.remove(), 1500);
}

const SOLDIER_DEFS = `<symbol id="soldier" viewBox="0 0 24 32" overflow="visible">
  <path d="M5 19 L7 14 Q12 12 17 14 L19 19 L17 31 L13 31 L12 24 L11 31 L7 31 Z" style="fill:var(--sc)" stroke="#fff" stroke-width="1.3" stroke-linejoin="round"/>
  <circle cx="12" cy="9.5" r="4" fill="#f2cfa5" stroke="#fff" stroke-width="1"/>
  <path d="M6.5 9 Q6.5 1.5 12 1.5 Q17.5 1.5 17.5 9 Z" style="fill:var(--sc)" stroke="#fff" stroke-width="1.3" stroke-linejoin="round"/>
  <rect x="5" y="8.2" width="14" height="1.8" rx=".9" fill="#1b1b1b"/>
  <path d="M20.5 13 L21 31" stroke="#1b1b1b" stroke-width="2" stroke-linecap="round"/>
  <path d="M20.5 13 L20.3 7.5" stroke="#d8d8d8" stroke-width="1.3" stroke-linecap="round"/>
</symbol>`;
const FORM = [[0, 0], [-14, 9], [14, 9], [-28, 18], [0, 18], [28, 18]];
const FORM_SPR = [[0, 0], [-20, 8], [20, 8], [-40, 16], [0, 16], [40, 16]];

/* One soldier: an atlas sprite when the sprite sheets are available, otherwise the vector icon. */
function soldierG(color, label, { frame = 'idle', flip = 1 } = {}) {
  const g = svgEl('g', {}, fxLayer);
  let labelY = -28;
  if (Spr.has(color)) {
    g.spr = Spr.make(g, frame, color, { flip });
    labelY = -(Spr.size(frame).h * Spr.K) - 4;
  } else {
    g.style.setProperty('--sc', color);
    const inner = svgEl('g', { class: 'sol' }, g);
    svgEl('use', { href: '#soldier', x: -9, y: -24, width: 18, height: 24 }, inner);
  }
  if (label !== null && label !== undefined) {
    const t = svgEl('text', { class: 'fxlabel', y: labelY }, g);
    t.textContent = label;
  }
  return g;
}

/* A squad marches from one territory towards another (stop = fraction of the way). */
function march(from, to, color, n, { stop = 1, dur = 700, label = null } = {}) {
  const a = startPoint(from, to), b = pos(to);
  const dir = b.x >= a.x ? 1 : -1;
  const tx = a.x + (b.x - a.x) * stop, ty = a.y + (b.y - a.y) * stop;
  const gs = [], anims = [];
  const form = Spr.has(color) ? FORM_SPR : FORM;
  for (let i = 0; i < Math.min(Math.max(n, 1), 6); i++) {
    const [ox, oy] = [form[i][0] * dir, form[i][1]];
    const g = soldierG(color, i === 0 ? label : null, { frame: 'walk1', flip: dir });
    g.classList.add('marching');
    if (g.spr) g.spr.cycle(['walk1', 'walk2', 'walk3', 'walk4'], 105);
    g.style.transform = `translate(${a.x + ox}px,${a.y + oy}px)`;
    anims.push(g.animate([{ transform: `translate(${a.x + ox}px,${a.y + oy}px)` }, { transform: `translate(${tx + ox}px,${ty + oy}px)` }],
      { duration: dur, delay: i * 70, easing: 'ease-in-out', fill: 'both' }));
    gs.push(g);
  }
  const done = () => { gs.forEach(g => { g.classList.remove('marching'); if (g.spr) { g.spr.stop(); g.spr.set('idle'); } }); return { gs, x: tx, y: ty }; };
  // WAAPI promises never settle in a hidden tab, so never wait longer than the animation should take
  return Promise.race([Promise.all(anims.map(x => x.finished)), sleep(dur + 450)]).then(done, done);
}

function fadeOut(gs, ms = 350) {
  gs.forEach(g => {
    if (g.spr) g.spr.stop();
    g.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms, fill: 'forwards' }).finished.then(() => g.remove(), () => g.remove());
    setTimeout(() => g.remove(), ms + 250);   // WAAPI never finishes in a hidden tab
  });
}

function fall(g) {
  if (g.spr) {
    g.spr.stop();
    g.spr.set('hit');
    setTimeout(() => g.spr.set('fall'), 200);
    setTimeout(() => g.spr.set('dead'), 480);
    return;
  }
  g.querySelector('.sol').animate([{ transform: 'rotate(0) translateY(0)', opacity: 1 }, { transform: 'rotate(85deg) translateY(6px)', opacity: 0 }],
    { duration: 650, easing: 'ease-in', fill: 'forwards' });
}

/* One-shot effect made of atlas frames, centred on (x, y). Falls back to nothing if sprites are missing. */
function playFrames(names, x, y, { k = 0.5, ms = 80, scale = null } = {}) {
  if (!Spr.ready) return Promise.resolve();
  const g = svgEl('g', {}, fxLayer);
  const s = Spr.make(g, names[0], Spr.any(), { k });
  const m = Spr.size(names[0]);
  g.style.transform = `translate(${x}px,${y + m.h * k / 2}px)`;
  if (scale) g.animate([{ transform: `translate(${x}px,${y + m.h * k / 2}px) scale(${scale[0]})` }, { transform: `translate(${x}px,${y + m.h * k / 2}px) scale(${scale[1]})` }], { duration: names.length * ms, easing: 'ease-out' });
  let i = 0;
  const t = setInterval(() => { if (++i < names.length) s.set(names[i]); }, ms);
  const total = names.length * ms + 60;
  return sleep(total).then(() => { clearInterval(t); fadeOut([g], 120); });
}

function burst(x, y) {
  if (Spr.ready) { playFrames(['spark'], x, y, { k: 0.34, ms: 360, scale: [0.4, 1.3] }); return; }
  const g = svgEl('g', {}, fxLayer);
  for (let i = 0; i < 9; i++) {
    const a = Math.PI * 2 * i / 9;
    svgEl('line', { x1: Math.cos(a) * 6, y1: Math.sin(a) * 6, x2: Math.cos(a) * 24, y2: Math.sin(a) * 24, stroke: '#ffd166', 'stroke-width': 3.5, 'stroke-linecap': 'round' }, g);
  }
  svgEl('circle', { r: 9, fill: '#fff3b0' }, g);
  g.animate([{ transform: `translate(${x}px,${y}px) scale(.3)`, opacity: 1 }, { transform: `translate(${x}px,${y}px) scale(1.7)`, opacity: 0 }],
    { duration: 520, easing: 'ease-out', fill: 'forwards' }).finished.then(() => g.remove(), () => g.remove());
}

const boomAt = (x, y, big) => playFrames(['boom1', 'boom2', 'boom3', 'boom4', 'boom5', 'boom6'], x, y, { k: big ? 0.62 : 0.44, ms: 85 });
const puffAt = (x, y) => playFrames(['dust'], x, y, { k: 0.4, ms: 450, scale: [0.6, 1.2] });
const hitSpark = (x, y) => playFrames(['hitspark'], x, y, { k: 0.4, ms: 380, scale: [0.5, 1.2] });

/* A field cannon behind the attacking squad: loads while the dice roll, fires when the result is known. */
function makeCannon(from, to, color) {
  const a = startPoint(from, to), b = pos(to);
  const dir = b.x >= a.x ? 1 : -1;
  const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
  let cx = a.x - dx / len * 34, cy = a.y - dy / len * 34 + 16;
  if (isWrap(from, to)) { cx = b.x < MAP.width / 2 ? 24 : MAP.width - 24; cy = b.y + 18; }   // behind the edge, inside the map
  const g = svgEl('g', {}, fxLayer);
  g.style.transform = `translate(${cx}px,${cy}px)`;
  const k = 0.3;
  const s = Spr.make(g, 'cannon_load', color, { k, flip: dir });
  g.spr = s;
  g.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300 });
  return {
    g,
    async fire(target, hit) {
      const m = Spr.size('cannon_fire');
      s.set('cannon_fire');
      Sfx.play('thud');
      const mx = cx + (m.w * 0.63 - m.ax) * k * dir, my = cy - m.h * k * 0.55;
      const ball = svgEl('g', {}, fxLayer);
      Spr.make(ball, 'cannonball', color, { k: 0.45 });
      const tx = target.x, ty = target.y - 4;
      const anim = ball.animate([
        { transform: `translate(${mx}px,${my}px)` },
        { transform: `translate(${(mx + tx) / 2}px,${Math.min(my, ty) - 46}px)`, offset: 0.5 },
        { transform: `translate(${tx}px,${ty}px)` },
      ], { duration: 460, easing: 'linear', fill: 'forwards' });
      setTimeout(() => s.set('cannon_recoil'), 240);
      await Promise.race([anim.finished, sleep(520)]).catch(() => {});
      ball.remove();
      if (!hit) puffAt(tx, ty);
    },
  };
}

function plantFlag(id, color) {
  const p = pos(id);
  const g = svgEl('g', {}, fxLayer);
  const t = `translate(${p.x}px,${p.y + 12}px)`;
  g.style.transform = t;
  if (Spr.has(color)) {
    const s = Spr.make(g, 'flag1', color, { k: 0.4 });
    s.cycle(['flag1', 'flag2', 'flag3', 'flag4'], 140);
    g.spr = s;
  } else {
    svgEl('line', { x1: 0, y1: 0, x2: 0, y2: -36, stroke: '#eee', 'stroke-width': 2.5, 'stroke-linecap': 'round' }, g);
    svgEl('polygon', { points: '0,-36 22,-29 0,-22', fill: color, stroke: '#fff', 'stroke-width': 1.5 }, g);
  }
  g.animate([{ transform: `${t} scale(0)` }, { transform: `${t} scale(1.2)`, offset: .6 }, { transform: `${t} scale(1)` }], { duration: 650, easing: 'ease-out' });
  setTimeout(() => fadeOut([g], 400), 1500);
}

function dropIn(id, color, n) {
  const p = pos(id);
  for (let i = 0; i < Math.min(n, 3); i++) {
    const g = soldierG(color);
    const x = p.x + (i - 1) * 18, y = p.y + 10;
    g.style.transform = `translate(${x}px,${y}px)`;
    g.animate([{ transform: `translate(${x}px,${y - 55}px)`, opacity: 0 }, { transform: `translate(${x}px,${y}px)`, opacity: 1 }],
      { duration: 480, delay: i * 90, easing: 'cubic-bezier(.3,1.5,.5,1)', fill: 'backwards' });
    setTimeout(() => fadeOut([g], 300), 1000 + i * 90);
  }
}

function banner(title, sub, color) {
  const b = $('#banner');
  b.classList.add('hidden');
  void b.offsetWidth;
  b.innerHTML = `<span style="color:${color}">${title}</span><small>${sub}</small>`;
  b.classList.remove('hidden');
  clearTimeout(banner.t);
  banner.t = setTimeout(() => b.classList.add('hidden'), 1900);
}

function toast(msg, kind = '') {
  if (kind === 'err') Sfx.play('error');
  const box = $('#toasts');
  const d = document.createElement('div');
  d.className = 'toast ' + kind;
  d.textContent = msg;
  box.appendChild(d);
  setTimeout(() => d.remove(), 3700);
}

/* ======================================================================
   MENU / BOOT
   ====================================================================== */
function showMenu() {
  const host = G.seat === (S.host ?? 0);
  const renamable = S.players.filter(p => p.id === G.seat || (host && p.type === 'ai'));
  const humans = S.players.filter(p => p.type === 'human' && p.id !== 0 && p.alive);
  showModal(`<h2>☰ منو</h2><p>${window.Net ? 'بازی روی دستگاه میزبان (در مرورگر او) ذخیره می‌شود؛ هر زمان می‌توانید دوباره وارد شوید.' : 'بازی روی سرور ذخیره می‌شود؛ هر زمان می‌توانید با همین دستگاه دوباره وارد شوید.'}</p>
    <div class="actions" style="justify-content:flex-start;flex-wrap:wrap">
      <button class="btn" id="mCopy">📋 کپی لینک دعوت</button>
      <a class="btn" href="${window.Net ? 'guide/guide.html' : 'docs/guide/guide.html'}" target="_blank" rel="noopener">📖 راهنمای بازی</a>
      <button class="btn primary" id="mBack">بازگشت به منوی اصلی</button>
      ${host ? '<button class="btn danger" id="mDel">حذف این بازی</button>' : ''}
      <button class="btn" id="mClose">بستن</button></div>
    ${renamable.length ? `<h3 style="margin:14px 0 6px">✏️ تغییر نام</h3><div class="rename-list">${renamable.map(p => `<div class="prow"><span class="swatch" style="background:${p.color};width:22px;height:22px"></span><input type="text" maxlength="20" data-rn="${p.id}" value="${esc(p.name)}"></div>`).join('')}</div>` : ''}
    ${host && humans.length ? `<h3 style="margin:16px 0 6px">بازیکن غایب؟ او را به ربات بسپارید:</h3><div class="actions" style="justify-content:flex-start;flex-wrap:wrap;margin:0">${humans.map(p => `<button class="btn sm" data-toai="${p.id}"><span style="color:${p.color}">●</span> ${esc(p.name)} ← 🤖</button>`).join('')}</div>` : ''}`, m => {
    $('#mCopy', m).onclick = async () => { navigator.clipboard?.writeText(await inviteUrl(G.id)); toast('لینک کپی شد', 'ok'); };
    $('#mBack', m).onclick = () => { closeModal(); leaveToLobby(); };
    $('#mClose', m).onclick = closeModal;
    m.querySelectorAll('[data-rn]').forEach(el => el.onchange = async () => {
      const r = await gapi('rename', { seat: +el.dataset.rn, name: el.value });
      if (!r.ok) return toast(r.error, 'err');
      if (+el.dataset.rn === G.seat) store.set('risk_name', el.value);
      toast('نام تغییر کرد', 'ok');
      await applyResult(r);
    });
    const del = $('#mDel', m);
    if (del) del.onclick = async () => { await api('delete', { id: G.id, token: G.token }); leaveToLobby(); };
    m.querySelectorAll('[data-toai]').forEach(b => b.onclick = async () => {
      const r = await gapi('to_ai', { seat: +b.dataset.toai });
      closeModal();
      if (r.ok) await applyResult(r); else toast(r.error, 'err');
    });
  });
}

/* ---------------------------------------------------------- host migration (static build) */
function updateHostBanner() {
  let el = $('#hostBanner');
  const need = window.Net && G && S && Net.isRemote(G.id) && S.phase !== 'over' && !$('#game').classList.contains('hidden');
  const age = need ? Net.hostAge(G.id) : 0;
  if (!need || age < 20000) { if (el) el.remove(); return; }
  if (!el) { el = document.createElement('div'); el.id = 'hostBanner'; el.className = 'host-banner'; document.body.appendChild(el); }
  const mins = Math.floor(age / 60000);
  if (Net.canClaim(G.id) && G.seat !== null) {
    if (!$('#claimBtn', el)) {
      el.innerHTML = `⚠️ میزبان بیش از ۱۵ دقیقه است که پاسخ نمی‌دهد. <button class="btn sm primary" id="claimBtn">👑 ادعای میزبانی</button>`;
      $('#claimBtn', el).onclick = claimHost;
    }
  } else {
    el.textContent = `⚠️ ارتباط با میزبان قطع است (${fa(mins)} دقیقه). پس از ۱۵ دقیقه می‌توانید میزبانی را بگیرید.`;
  }
}

async function claimHost() {
  const me = S.players[G.seat];
  const token = tokens.get(G.id);
  showModal('<h2>👑 ادعای میزبانی</h2><p id="claimMsg">در حال آماده‌سازی…</p>', () => {});
  const r = await Net.claimHost(G.id, G.seat, me.name, t => { const e = $('#claimMsg'); if (e) e.textContent = t; });
  closeModal();
  if (!r.ok) return toast(r.error, 'err');
  tokens.set(G.id, token);                      // now a local game: the token lives under the plain key
  G.token = token;
  history.replaceState(null, '', roomQuery(G.id));
  $('#hostBanner')?.remove();
  stat('host-claim');
  toast('اکنون میزبان بازی هستید؛ دوستانتان خودکار وصل می‌شوند.', 'ok');
  await poll();
  postUpdate();
}

if (window.Net) {
  Net.askVote = ({ name }) => new Promise(res => {
    let done = false;
    const finish = v => { if (done) return; done = true; clearTimeout(t); closeModal(); res(v); };
    const t = setTimeout(() => finish(null), 60000);
    showModal(`<h2>👑 درخواست انتقال میزبانی</h2><p>«${esc(name)}» می‌خواهد میزبان بازی شود، چون میزبان فعلی بیش از ۱۵ دقیقه پاسخ نمی‌دهد. موافقید؟</p>
      <div class="actions"><button class="btn" id="vNo2">مخالفم</button><button class="btn good" id="vYes2">موافقم</button></div>`, m => {
      $('#vNo2', m).onclick = () => finish(false);
      $('#vYes2', m).onclick = () => finish(true);
    });
  });
  setInterval(updateHostBanner, 3000);
}

document.addEventListener('DOMContentLoaded', () => {
  $('#menuBtn').onclick = showMenu;
  window.addEventListener('resize', () => { if (S) positionActPop(); });
  const snd = $('#sndBtn');
  const paintSnd = () => { snd.textContent = Sfx.enabled ? '🔊' : '🔇'; snd.title = Sfx.enabled ? 'قطع صدا' : 'وصل صدا'; };
  snd.onclick = () => { Sfx.setEnabled(!Sfx.enabled); paintSnd(); };
  paintSnd();
  document.addEventListener('click', e => { if (e.target.closest('.btn, .choice, .seg button, .swatch')) Sfx.play('click'); });
  document.addEventListener('pointerdown', () => Sfx.loadFiles(), { once: true });
  initPanZoom();
  initLobby();
});
})();
