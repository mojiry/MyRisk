/*
 * Serverless transport. Replaces api.php when the game is hosted as a static site (GitHub Pages / PWA):
 *   - the HOST's browser runs the rules engine (engine.js) and stores games in localStorage;
 *   - GUESTS reach it through a WebRTC data channel (PeerJS, public signalling broker, direct P2P afterwards).
 * app.js only calls Net.call(body) and receives the same JSON api.php used to return.
 *
 * Host migration: the host keeps pushing an ENCRYPTED backup of the game to every guest. Each human's private data
 * (hand, mission) is sealed with a key derived from that player's own secret token, so a guest can store the backup
 * but cannot read anyone else's cards. If the host is gone for 15 minutes a guest may claim the host role; when all
 * reachable guests agree, the claimant continues the game from the newest backup and takes over the same address.
 * A returning host notices the new host (whois), becomes a guest and gets his seat and cards back with his token.
 */
(() => {
'use strict';

const E = window.RiskEngine;
const PEER_PREFIX = 'rg-';
const DEAD_MS = 15 * 60 * 1000;            // host silent this long -> a guest may claim the host role
const DEAD_TOLERANCE_MS = 14 * 60 * 1000;  // voters accept slightly earlier (clock/offset differences)
const GUEST_ACTIONS = new Set(['state', 'report', 'join', 'rename', 'place', 'trade', 'end_draft', 'attack', 'occupy',
  'end_attack', 'fortify', 'move', 'end_turn', 'ai_step']);
const fail = (error, net = false) => ({ ok: false, error, net });
const ls = {
  get: k => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } },
  del: k => { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};

const Net = { remote: new Set(), hosts: new Map(), conns: new Map(), voters: new Map(), pending: new Set(), statusFns: [],
  askVote: async () => null, claimLock: null };
const emit = () => Net.statusFns.forEach(f => { try { f(Net.status()); } catch { /* ignore */ } });
Net.onStatus = f => Net.statusFns.push(f);
Net.isRemote = id => Net.remote.has(id);
Net.setRemote = (id, on = true) => {
  if (on) { Net.remote.add(id); return; }
  Net.remote.delete(id);
  const v = Net.voters.get(id);
  if (v) { try { v.peer.destroy(); } catch { /* ignore */ } Net.voters.delete(id); }
};
Net.hasLocal = id => E.Storage.exists(id);
Net.status = () => ({ guests: [...Net.hosts.values()].reduce((n, h) => n + h.guests.size, 0), hosting: Net.hosts.size });

/* ------------------------------------------------------------------ crypto */
const te = new TextEncoder(), td = new TextDecoder();
const sha = async s => new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode(s)));
const toHex = u => Array.from(u, b => b.toString(16).padStart(2, '0')).join('');
const b64 = u => btoa(String.fromCharCode(...u));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const authHash = async token => toHex(await sha('auth:' + token));
const aesKey = async token => crypto.subtle.importKey('raw', await sha('enc:' + token), 'AES-GCM', false, ['encrypt', 'decrypt']);
async function seal(token, obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(token), te.encode(JSON.stringify(obj))));
  return b64(iv) + '.' + b64(ct);
}
async function unseal(token, s) {
  const [iv, ct] = s.split('.');
  return JSON.parse(td.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, await aesKey(token), unb64(ct))));
}

/* ----------------------------------------------------------------- backups */
async function makeBackup(id) {
  if (!crypto.subtle) return null;                     // insecure context (plain http): no backups
  const raw = E.Storage.read(id);
  const g = JSON.parse(JSON.stringify(raw));
  delete g.deck; g.evlog = []; g.log = g.log.slice(-60);
  const over = g.phase === 'over';
  for (const p of g.players) {
    if (p.type !== 'human') continue;
    if (p.token) { p.th = await authHash(p.token); p.enc = await seal(p.token, { cards: p.cards, mission: p.mission }); }
    p.token = ''; p.cards = [];
    if (!over || p.th) { if (!over) p.mission = null; }   // finished games reveal missions anyway
  }
  return { v: raw.version, t: Date.now(), data: g };
}
const loadBackup = id => E.Storage.readBackup(id);
function saveBackup(id, b) {
  const cur = loadBackup(id);
  if (cur && cur.v >= b.v) return;
  E.Storage.writeBackup(id, { v: b.v, t: Date.now(), data: b.data });
  ls.set('risk_lastok_' + id, String(Date.now()));
}
Net.deleteBackup = id => { E.Storage.deleteBackup(id); ls.del('risk_lastok_' + id); };

/* How long the host has been unreachable (0 while healthy). */
Net.hostAge = id => {
  const t = Number(ls.get('risk_lastok_' + id) || 0);
  if (t) return Date.now() - t;
  const b = loadBackup(id);
  return b ? Date.now() - b.t : 0;
};
const markOk = id => ls.set('risk_lastok_' + id, String(Date.now()));
Net.canClaim = id => Net.isRemote(id) && !!loadBackup(id) && Net.hostAge(id) >= DEAD_MS;

/* -------------------------------------------------- restore a returning human */
async function prepare(id, token) {
  if (!token || !Net.pending.has(id)) return;
  let raw;
  try { raw = E.Storage.read(id); } catch { return; }
  const h = await authHash(token);
  const p = raw.players.find(x => x.th === h);
  if (p && p.enc) {
    try { E.restoreSeat(id, p.id, token, await unseal(token, p.enc)); } catch { /* wrong key: leave as is */ }
  }
  if (!E.needsRestore(id)) Net.pending.delete(id);
}

/* ------------------------------------------------------------------ host side */
function scheduleBackup(id) {
  const h = Net.hosts.get(id);
  if (!h || h.timer) return;
  h.timer = setTimeout(async () => {
    h.timer = null;
    if (!h.guests.size) return;
    try {
      const b = await makeBackup(id);
      if (b) for (const c of h.guests) { try { c.send({ push: 'backup', id, backup: b }); } catch { /* guest left */ } }
    } catch { /* ignore */ }
  }, 1500);
}
function afterHandle(id, res) {
  const h = Net.hosts.get(id);
  if (!h || !res || !res.ok || !res.state) return;
  if (res.state.version !== h.lastV) { h.lastV = res.state.version; scheduleBackup(id); }
}

Net.host = id => {
  if (!window.Peer || Net.hosts.has(id)) return;
  const h = { peer: null, guests: new Set(), tries: 0, stopped: false, timer: null, lastV: -1 };
  Net.hosts.set(id, h);
  if (E.needsRestore(id)) Net.pending.add(id);
  const open = () => {
    if (h.stopped) return;
    const peer = new window.Peer(PEER_PREFIX + id, { debug: 0 });
    h.peer = peer;
    peer.on('connection', conn => {
      conn.on('open', async () => {
        h.guests.add(conn); emit();
        try { const b = await makeBackup(id); if (b) conn.send({ push: 'backup', id, backup: b }); } catch { /* ignore */ }
      });
      conn.on('close', () => { h.guests.delete(conn); emit(); });
      conn.on('error', () => { h.guests.delete(conn); emit(); });
      conn.on('data', async msg => {
        if (!msg || typeof msg.rid !== 'number' || !msg.body) return;
        const b = msg.body;
        let res;
        if (b.action === 'whois') res = { ok: true, epoch: E.localEpoch(id) };
        else if (b.id === id && GUEST_ACTIONS.has(b.action)) {
          await prepare(id, String(b.token || ''));
          res = E.handle(b);
          afterHandle(id, res);
        } else res = fail('عمل مجاز نیست.');
        try { conn.send({ rid: msg.rid, res }); } catch { /* guest left */ }
      });
    });
    peer.on('disconnected', () => { if (!h.stopped && !peer.destroyed) peer.reconnect(); });
    peer.on('error', err => {
      // The broker keeps a dead id for a short while after a page reload; retry until it is released.
      if (err.type === 'unavailable-id' && h.tries++ < 12) { peer.destroy(); setTimeout(open, 3000); }
    });
  };
  open();
};
Net.stopHost = id => {
  const h = Net.hosts.get(id);
  if (!h) return;
  h.stopped = true;
  clearTimeout(h.timer);
  try { h.peer && h.peer.destroy(); } catch { /* ignore */ }
  Net.hosts.delete(id);
  emit();
};

/* ----------------------------------------------------------------- guest side */
function connectGuest(id) {
  const cur = Net.conns.get(id);
  if (cur && cur.conn && cur.conn.open) return Promise.resolve(cur);
  if (cur && cur.pending) return cur.pending;
  const rec = { peer: null, conn: null, rid: 0, wait: new Map(), pending: null };
  Net.conns.set(id, rec);
  rec.pending = new Promise((resolve, reject) => {
    if (!window.Peer) return reject(new Error('کتابخانهٔ ارتباط بارگذاری نشده است.'));
    let done = false;
    const finish = (ok, err) => {
      if (done) return;
      done = true; clearTimeout(timer); rec.pending = null;
      if (ok) resolve(rec); else { try { rec.peer && rec.peer.destroy(); } catch { /* ignore */ } Net.conns.delete(id); reject(err); }
    };
    const timer = setTimeout(() => finish(false, new Error('میزبان پیدا نشد؛ مطمئن شوید صفحهٔ بازی نزد میزبان باز است.')), 15000);
    const peer = new window.Peer({ debug: 0 });
    rec.peer = peer;
    peer.on('error', err => finish(false, new Error(err.type === 'peer-unavailable'
      ? 'میزبان آنلاین نیست یا کد بازی اشتباه است.' : 'اتصال برقرار نشد (' + err.type + ').')));
    peer.on('open', () => {
      const conn = peer.connect(PEER_PREFIX + id, { reliable: true, serialization: 'json' });
      rec.conn = conn;
      conn.on('open', () => finish(true));
      conn.on('data', msg => {
        if (msg && msg.push === 'backup') { saveBackup(id, msg.backup); return; }
        const w = msg && rec.wait.get(msg.rid);
        if (w) { rec.wait.delete(msg.rid); clearTimeout(w.t); w.resolve(msg.res); }
      });
      const drop = () => {
        for (const w of rec.wait.values()) { clearTimeout(w.t); w.resolve(fail('ارتباط با میزبان قطع شد.', true)); }
        rec.wait.clear();
        if (Net.conns.get(id) === rec) Net.conns.delete(id);
        try { peer.destroy(); } catch { /* ignore */ }
      };
      conn.on('close', drop);
      conn.on('error', drop);
    });
  });
  return rec.pending;
}

async function callRemote(body) {
  let rec;
  try { rec = await connectGuest(body.id); } catch (e) { return fail(e.message, true); }
  return new Promise(resolve => {
    const rid = ++rec.rid;
    const t = setTimeout(() => { rec.wait.delete(rid); resolve(fail('پاسخی از میزبان نرسید.', true)); }, 15000);
    rec.wait.set(rid, { resolve, t });
    try { rec.conn.send({ rid, body }); } catch { rec.wait.delete(rid); clearTimeout(t); resolve(fail('ارتباط با میزبان قطع شد.', true)); }
  });
}

/* While the host is away the guest still sees the game from its own backup (read-only). */
async function offline(body) {
  const b = loadBackup(body.id);
  if (!b) return null;
  if (body.action === 'report') { try { return E.backupReport(b.data); } catch (e) { return fail(e.message); } }
  if (body.action !== 'state') return null;
  let seat = null, priv = null;
  const token = String(body.token || '');
  if (token && crypto.subtle) {
    const h = await authHash(token);
    const p = b.data.players.find(x => x.th === h);
    if (p) { seat = p.id; try { priv = await unseal(token, p.enc); } catch { /* no hand shown */ } }
    if (p) b.data.players[p.id].token = token;
  }
  return E.backupState(b.data, seat, priv);
}

/* Each guest listens on a predictable id so the other guests can reach it when the host is gone. */
function ensureVoter(id, seat) {
  if (!window.Peer || Net.voters.has(id) || typeof seat !== 'number') return;
  const peer = new window.Peer(`${PEER_PREFIX}${id}-s${seat}`, { debug: 0 });
  Net.voters.set(id, { peer, seat });
  peer.on('connection', conn => conn.on('data', async msg => {
    if (!msg || msg.t !== 'claim') return;
    const r = await handleClaim(id, msg);
    try { conn.send({ t: 'vote', rid: msg.rid, ...r }); } catch { /* claimant left */ }
  }));
  peer.on('disconnected', () => { if (!peer.destroyed) peer.reconnect(); });
  peer.on('error', () => { /* id taken (second tab): this tab just can't vote */ });
}

async function handleClaim(id, msg) {
  if (!Net.isRemote(id)) return { ok: false, reason: 'این دستگاه خودش میزبان است.' };
  if (Net.hostAge(id) < DEAD_TOLERANCE_MS) return { ok: false, reason: 'ارتباط من با میزبان هنوز ۱۵ دقیقه قطع نشده است.' };
  const lock = Net.claimLock;
  if (lock && Date.now() < lock.until && lock.seat !== msg.seat) return { ok: false, reason: 'درخواست دیگری در جریان است.' };
  Net.claimLock = { seat: msg.seat, until: Date.now() + 90000 };
  const ans = await Net.askVote({ id, seat: msg.seat, name: msg.name });
  if (ans === null) return { ok: null };
  if (!ans) { Net.claimLock = null; return { ok: false, reason: 'مخالفت کرد.' }; }
  return { ok: true, backup: loadBackup(id) };
}

/** Opens a short-lived connection to one peer id and exchanges a single request/response. */
function ask(peerId, payload, openMs, answerMs) {
  return new Promise(resolve => {
    let peer;
    const end = v => { clearTimeout(t1); clearTimeout(t2); try { peer && peer.destroy(); } catch { /* ignore */ } resolve(v); };
    const t1 = setTimeout(() => end(null), openMs);
    let t2 = null;
    try { peer = new window.Peer({ debug: 0 }); } catch { return end(null); }
    peer.on('error', () => end(null));
    peer.on('open', () => {
      const conn = peer.connect(peerId, { reliable: true, serialization: 'json' });
      conn.on('open', () => {
        clearTimeout(t1);
        t2 = setTimeout(() => end(null), answerMs);
        conn.send(payload);
      });
      conn.on('data', m => { if (m && (m.rid !== undefined || m.t === 'vote')) end(m); });   // ignore the backup the host pushes on connect
      conn.on('error', () => end(null));
    });
  });
}

/** Is somebody hosting this game, and at which migration epoch? (used when a former host comes back) */
Net.whois = async id => {
  const r = await ask(PEER_PREFIX + id, { rid: 1, body: { action: 'whois', id } }, 5000, 5000);
  return r && r.res && r.res.ok ? r.res : null;
};
Net.localEpoch = id => E.localEpoch(id);
Net.hasOtherHumans = id => {
  try { const g = E.Storage.read(id); return g.phase !== 'over' && g.players.some(p => p.type === 'human' && p.claimed && p.id !== g.hostSeat); } catch { return false; }
};
/** A returning host that finds a newer host steps down: his copy is kept aside, he continues as a guest. */
Net.demote = id => {
  Net.stopHost(id);
  try {
    const raw = localStorage.getItem('risk_game_' + id);
    if (raw !== null) { localStorage.setItem('risk_old_' + id, raw); }
  } catch { /* ignore */ }
  E.Storage.delete(id);
  Net.pending.delete(id);
  Net.setRemote(id, true);
  markOk(id);
};

/**
 * A guest claims the host role. Everybody reachable must agree. Returns {ok, error?}.
 * onStage(text) lets the UI show progress.
 */
Net.claimHost = async (id, mySeat, myName, onStage = () => {}) => {
  const mine = loadBackup(id);
  if (!mine) return fail('نسخهٔ پشتیبان این بازی روی این دستگاه نیست.');
  if (Net.hostAge(id) < DEAD_TOLERANCE_MS) return fail('میزبان هنوز ۱۵ دقیقه متوقف نشده است.');
  const others = mine.data.players.filter(p => p.type === 'human' && p.claimed && p.id !== mySeat);
  onStage(others.length ? `در حال پرسیدن از ${others.length} بازیکن دیگر…` : 'بازیکن دیگری نیست؛ در حال انتقال…');
  const votes = await Promise.all(others.map(p => ask(`${PEER_PREFIX}${id}-s${p.id}`,
    { t: 'claim', rid: 1, seat: mySeat, name: myName }, 8000, 75000).then(v => ({ p, v }))));
  const no = votes.find(x => x.v && x.v.ok === false);
  if (no) return fail(`«${no.p.name}» موافق نبود: ${no.v.reason || ''}`);
  let best = mine;
  for (const x of votes) if (x.v && x.v.ok && x.v.backup && x.v.backup.v > best.v) best = x.v.backup;
  const silent = votes.filter(x => !x.v || x.v.ok === null).length;
  onStage('در حال راه‌اندازی میزبان جدید…');
  Net.setRemote(id, false);
  E.promote(id, best, mySeat);
  Net.pending.add(id);
  ls.del('risk_lastok_' + id);
  Net.host(id);
  return { ok: true, agreed: votes.length - silent, silent };
};

/* --------------------------------------------------------------------- router */
async function sounds() {
  try {
    const [files, cfgRaw] = await Promise.all([
      fetch('assets/audio/files.json').then(r => r.json()),
      fetch('assets/audio/sounds.json').then(r => r.json()),
    ]);
    const cfg = {};
    for (const row of cfgRaw.sounds || []) {
      if (!row.name) continue;
      cfg[row.name] = {};
      for (const k of ['start', 'duration', 'fade', 'volume', 'overlap']) if (k in row) cfg[row.name][k] = row[k];
    }
    return { ok: true, files, config: cfg };
  } catch { return { ok: true, files: {}, config: {} }; }
}

Net.call = async body => {
  const id = body.id ? String(body.id) : '';
  if (body.action === 'sounds') return sounds();
  if (body.action === 'list') {
    const res = E.handle(body);
    const have = new Set((res.games || []).map(g => g.id));
    res.games = (res.games || []).concat(E.Storage.listBackups().filter(g => !have.has(g.id)));
    res.games.sort((a, b) => b.updated - a.updated);
    return res;
  }
  if (body.action === 'delete' && id && !Net.hasLocal(id)) { Net.deleteBackup(id); return { ok: true }; }
  if (id && Net.isRemote(id)) {
    const res = await callRemote(body);
    if (res && res.ok) {
      markOk(id);
      if (typeof res.seat === 'number') ensureVoter(id, res.seat);
      return res;
    }
    if (res && res.net) { const off = await offline(body); if (off) return off; }
    return res;
  }
  await prepare(id, String(body.token || ''));
  const res = E.handle(body);
  // Whoever owns the game file hosts it: start accepting guests as soon as the game exists locally.
  const hid = body.action === 'create' && res.ok ? res.state.id : id;
  if (hid && res.ok && body.action !== 'delete' && (body.action === 'create' || !res.state || res.state.phase !== 'over')) Net.host(hid);
  if (hid && res.ok) afterHandle(hid, res);
  if (body.action === 'delete' && res.ok) Net.stopHost(id);
  return res;
};

window.Net = Net;
})();
