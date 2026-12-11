/*
 * Browser port of the PHP rules engine (src/*.php) so the game can run without a server
 * (GitHub Pages / PWA). The host's browser is the authority; guests talk to it over WebRTC (net.js).
 * Behaviour mirrors the PHP classes one-to-one — keep the two in sync.
 */
(() => {
'use strict';

class GameException extends Error {
  constructor(msg, code = 0) { super(msg); this.code = code; }
}

/* ------------------------------------------------------------------ random */
function rnd(min, max) {                       // inclusive, unbiased, crypto-grade (like random_int)
  const range = max - min + 1;
  const lim = Math.floor(0x100000000 / range) * range;
  const buf = new Uint32Array(1);
  let x;
  do { crypto.getRandomValues(buf); x = buf[0]; } while (x >= lim);
  return min + (x % range);
}
function hex(bytes) {
  const b = new Uint8Array(bytes);
  crypto.getRandomValues(b);
  return Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
}
function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = rnd(0, i);
    [a[i], a[j]] = [a[j], a[i]];
  }
}
const clone = o => JSON.parse(JSON.stringify(o));
const now = () => Math.floor(Date.now() / 1000);
const sub = (s, n) => Array.from(String(s)).slice(0, n).join('');
const sum = a => a.reduce((x, y) => x + y, 0);

/* ----------------------------------------------------------------- MapData */
const CONTINENTS = {
  na: { name: 'آمریکای شمالی', bonus: 5, color: '#7fb34a' },
  sa: { name: 'آمریکای جنوبی', bonus: 2, color: '#e8d34a' },
  eu: { name: 'اروپا', bonus: 5, color: '#5b8fd0' },
  af: { name: 'آفریقا', bonus: 3, color: '#e0902f' },
  as: { name: 'آسیا', bonus: 7, color: '#d9534f' },
  au: { name: 'استرالیا', bonus: 2, color: '#b06ab8' },
};
const RAW = {
  alaska: ['آلاسکا', 'na', 90, 192, ['nwt', 'alberta', 'kamchatka']],
  nwt: ['قلمرو شمال‌غربی', 'na', 210, 192, ['alberta', 'ontario', 'greenland']],
  greenland: ['گرینلند', 'na', 444, 120, ['ontario', 'quebec', 'iceland']],
  alberta: ['آلبرتا', 'na', 198, 252, ['ontario', 'wus']],
  ontario: ['انتاریو', 'na', 264, 276, ['quebec', 'wus', 'eus']],
  quebec: ['کبک', 'na', 354, 252, ['eus']],
  wus: ['غرب آمریکا', 'na', 192, 318, ['eus', 'camerica']],
  eus: ['شرق آمریکا', 'na', 270, 330, ['camerica']],
  camerica: ['آمریکای مرکزی', 'na', 234, 420, ['venezuela']],

  venezuela: ['ونزوئلا', 'sa', 336, 492, ['peru', 'brazil']],
  peru: ['پرو', 'sa', 312, 570, ['brazil', 'argentina']],
  brazil: ['برزیل', 'sa', 390, 558, ['argentina', 'nafrica']],
  argentina: ['آرژانتین', 'sa', 336, 678, []],

  iceland: ['ایسلند', 'eu', 513, 183, ['gbritain', 'scandinavia']],
  gbritain: ['بریتانیا', 'eu', 543, 258, ['scandinavia', 'neurope', 'weurope']],
  scandinavia: ['اسکاندیناوی', 'eu', 618, 198, ['neurope', 'ukraine']],
  ukraine: ['اوکراین', 'eu', 708, 252, ['neurope', 'seurope', 'ural', 'afghanistan', 'mideast']],
  neurope: ['اروپای شمالی', 'eu', 636, 282, ['seurope', 'weurope']],
  seurope: ['اروپای جنوبی', 'eu', 642, 342, ['weurope', 'mideast', 'egypt', 'nafrica']],
  weurope: ['اروپای غربی', 'eu', 549, 339, ['nafrica']],

  nafrica: ['شمال آفریقا', 'af', 570, 420, ['egypt', 'eafrica', 'congo']],
  egypt: ['مصر', 'af', 663, 402, ['mideast', 'eafrica']],
  eafrica: ['شرق آفریقا', 'af', 714, 492, ['congo', 'safrica', 'madagascar', 'mideast']],
  congo: ['کنگو', 'af', 642, 516, ['safrica']],
  safrica: ['جنوب آفریقا', 'af', 636, 618, ['madagascar']],
  madagascar: ['ماداگاسکار', 'af', 726, 618, []],

  ural: ['اورال', 'as', 798, 204, ['siberia', 'afghanistan', 'china']],
  siberia: ['سیبری', 'as', 870, 168, ['yakutsk', 'irkutsk', 'mongolia', 'china']],
  yakutsk: ['یاکوتسک', 'as', 972, 156, ['irkutsk', 'kamchatka']],
  kamchatka: ['کامچاتکا', 'as', 1074, 186, ['irkutsk', 'mongolia', 'japan']],
  irkutsk: ['ایرکوتسک', 'as', 936, 228, ['mongolia']],
  mongolia: ['مغولستان', 'as', 936, 288, ['japan', 'china']],
  japan: ['ژاپن', 'as', 1038, 336, []],
  afghanistan: ['افغانستان', 'as', 786, 336, ['china', 'india', 'mideast']],
  china: ['چین', 'as', 948, 372, ['india', 'siam']],
  mideast: ['ایران', 'as', 726, 408, ['india']],
  india: ['هند', 'as', 840, 438, ['siam']],
  siam: ['سیام', 'as', 924, 474, ['indonesia']],

  indonesia: ['اندونزی', 'au', 948, 552, ['newguinea', 'waustralia']],
  newguinea: ['گینه نو', 'au', 1062, 570, ['waustralia', 'eaustralia']],
  waustralia: ['غرب استرالیا', 'au', 1008, 654, ['eaustralia']],
  eaustralia: ['شرق استرالیا', 'au', 1068, 666, []],
};
const WRAP = [['alaska', 'kamchatka']];

const MapData = (() => {
  const terr = {};
  for (const [id, [name, cont, x, y]] of Object.entries(RAW)) terr[id] = { id, name, continent: cont, x, y, neighbors: [] };
  for (const [id, row] of Object.entries(RAW)) {
    for (const o of row[4]) {
      if (!terr[id].neighbors.includes(o)) terr[id].neighbors.push(o);
      if (!terr[o].neighbors.includes(id)) terr[o].neighbors.push(id);
    }
  }
  const members = {};
  for (const [id, row] of Object.entries(RAW)) (members[row[1]] ||= []).push(id);
  return {
    CONTINENTS,
    ids: () => Object.keys(RAW),
    name: id => RAW[id] ? RAW[id][0] : id,
    continentOf: id => RAW[id][1],
    neighbors: id => (terr[id] ? terr[id].neighbors : []),
    adjacent: (a, b) => (terr[a] ? terr[a].neighbors : []).includes(b),
    continentMembers: () => members,
    clientPayload: () => ({ continents: CONTINENTS, territories: terr, wrap: WRAP, width: 1200, height: 896, image: 'assets/img/map2.jpg' }),
  };
})();

/* ------------------------------------------------------------------ Player */
const PALETTE = ['#eab308', '#3b82f6', '#22c55e', '#a855f7', '#f97316', '#14b8a6', '#ec4899', '#cbd5e1'];
const LEVELS = ['easy', 'medium', 'hard'];
const newPlayer = (id, name, type, color) => ({
  id, name, type, color, cards: [], mission: null, alive: true, pending: 0, level: 'medium', token: '', claimed: true,
  stats: { attacks: 0, killed: 0, lost: 0, conquered: 0, eliminated: 0, traded: 0, lostLand: 0 }, outTurn: null,
});
const isAi = p => p.type === 'ai';

/* -------------------------------------------------------------------- Game */
const START_ARMIES = { 2: 40, 3: 35, 4: 30, 5: 25, 6: 20 };

class Game {
  constructor() {
    this.id = ''; this.created = 0; this.version = 0; this.options = {};
    this.players = []; this.territories = {};
    this.phase = 'lobby'; this.current = 0; this.turn = 1;
    this.deck = []; this.discard = []; this.tradeCount = 0; this.conquered = false;
    this.pendingConquest = null; this.winner = null; this.aiActions = 0;
    this.log = []; this.evSeq = 0; this.winType = null; this.winText = ''; this.endedAt = 0;
    this.history = []; this.evlog = [];
    this.hostSeat = 0; this.hostEpoch = 0;
    this.cards = new CardManager(this);
    this.missions = new MissionManager(this);
  }

  /* ---- setup */
  static create(id, opts, cfg) {
    const n = cfg.length;
    if (n < 2 || n > 6) throw new GameException('تعداد بازیکنان باید بین ۲ تا ۶ نفر باشد.');
    const g = new Game();
    g.id = id; g.created = now(); g.phase = 'lobby';
    g.options = {
      win: opts.win === 'mission' ? 'mission' : 'world',
      cards: opts.cards === 'stars' ? 'stars' : 'classic',
      starThreshold: Math.max(5, Math.min(20, parseInt(opts.starThreshold, 10) || 10)),
    };
    const used = [];
    cfg.forEach((c, i) => {
      let color = String(c.color || '');
      if (!PALETTE.includes(color) || used.includes(color)) color = PALETTE.find(x => !used.includes(x));
      used.push(color);
      const type = i === 0 ? 'human' : (c.type === 'ai' ? 'ai' : 'human');
      let name = sub(String(c.name || '').trim(), 20);
      if (name === '' || (type === 'human' && i > 0)) name = type === 'ai' ? 'ربات ' + i : 'بازیکن ' + (i + 1);
      const p = newPlayer(i, name, type, color);
      p.level = LEVELS.includes(c.level) ? c.level : 'medium';
      p.claimed = type === 'ai' || i === 0;
      if (i === 0) p.token = hex(16);
      g.players.push(p);
    });
    g.say(null, 'اتاق بازی ساخته شد؛ منتظر پیوستن بازیکنان…');
    return g;
  }

  join(name) {
    if (this.phase !== 'lobby') throw new GameException('بازی قبلاً شروع شده است.');
    for (const p of this.players) {
      if (!p.claimed && !isAi(p)) {
        name = sub(String(name).trim(), 20);
        p.name = name !== '' ? name : p.name;
        p.claimed = true;
        p.token = hex(16);
        this.say(p.id, `${this.nm(p.id)} به بازی پیوست.`);
        return p;
      }
    }
    throw new GameException('صندلی خالی وجود ندارد.');
  }

  rename(by, seat, name, level = null) {
    const p = this.players[seat];
    if (!p || (seat !== by && !(by === this.hostSeat && isAi(p)))) throw new GameException('اجازهٔ تغییر نام این بازیکن را ندارید.');
    name = sub(String(name).trim(), 20);
    if (name === '') throw new GameException('نام نمی‌تواند خالی باشد.');
    if (name !== p.name) {
      this.say(null, `«${p.name}» اکنون «${name}» نام دارد.`);
      p.name = name;
    }
    if (level !== null && by === this.hostSeat && isAi(p) && LEVELS.includes(level)) p.level = level;
  }

  seatByToken(token) {
    if (!token) return null;
    const p = this.players.find(x => x.token !== '' && x.token === token);
    return p ? p.id : null;
  }

  toAi(seat) {
    const p = this.players[seat];
    if (!p || isAi(p) || seat === this.hostSeat) throw new GameException('این بازیکن قابل تبدیل نیست.');
    p.type = 'ai'; p.claimed = true; p.level = 'medium'; p.token = '';
    this.say(null, `${this.nm(seat)} اکنون توسط هوش مصنوعی کنترل می‌شود.`);
  }

  start(fillAi = false) {
    if (this.phase !== 'lobby') throw new GameException('بازی قبلاً شروع شده است.');
    for (const p of this.players) {
      if (!p.claimed && !isAi(p)) {
        if (!fillAi) throw new GameException('هنوز همهٔ بازیکنان انسانی نپیوسته‌اند.');
        p.type = 'ai'; p.claimed = true; p.name = 'ربات ' + p.id;
      }
    }
    const n = this.players.length;
    const ids = MapData.ids();
    shuffle(ids);
    ids.forEach((tid, k) => { this.territories[tid] = { owner: k % n, armies: 1 }; });
    for (const p of this.players) {
      const mine = this.ownedIds(p.id);
      for (let extra = START_ARMIES[n] - mine.length; extra > 0; extra--) this.territories[mine[rnd(0, mine.length - 1)]].armies++;
    }
    this.cards.buildDeck();
    if (this.options.win === 'mission') this.missions.assign();
    this.current = rnd(0, n - 1);
    this.say(null, 'بازی شروع شد! قلمروها و سربازان به‌صورت تصادفی تقسیم شدند.');
    this.startTurn();
    this.snapshot();
  }

  record(events) {
    for (const e of events) this.evlog.push({ s: ++this.evSeq, e });
    if (this.evlog.length > 80) this.evlog = this.evlog.slice(-80);
  }
  eventsSince(seq) { return this.evlog.filter(x => x.s > seq).map(x => ({ ...x.e, s: x.s })); }

  /* ---- persistence */
  toArray() {
    const d = {};
    for (const k of ['id', 'created', 'version', 'options', 'phase', 'current', 'turn', 'deck', 'discard', 'tradeCount', 'conquered',
      'pendingConquest', 'winner', 'aiActions', 'log', 'evSeq', 'evlog', 'winType', 'winText', 'endedAt', 'history', 'hostSeat', 'hostEpoch', 'players', 'territories']) d[k] = this[k];
    return clone(d);
  }
  static fromArray(d) {
    const g = new Game();
    d = clone(d);
    for (const k of Object.keys(d)) if (k in g && k !== 'cards' && k !== 'missions') g[k] = d[k];
    for (const p of g.players) p.stats = { ...newPlayer(0, '', '', '').stats, ...(p.stats || {}) };
    return g;
  }

  /* ---- host migration */
  /** Starts hosting from a backup (see net.js): the hidden decks/hands are rebuilt, humans' private data restored later. */
  static promote(data, mySeat) {
    const g = Game.fromArray(data);
    g.hostSeat = mySeat;
    g.hostEpoch = (data.hostEpoch || 0) + 1;
    g.version = (data.version || 0) + 1000;       // clients ignore anything not newer than what they already show
    g.evSeq = (data.evSeq || 0) + 1000;
    g.evlog = [];
    if (g.phase !== 'lobby') {
      const known = new Set(g.discard.map(c => c.id));
      for (const p of g.players) for (const c of p.cards) known.add(c.id);
      g.deck = CardManager.allCards().filter(c => !known.has(c.id));
      shuffle(g.deck);
    }
    g.say(null, `«${g.players[mySeat].name}» اکنون میزبان بازی است.`);
    return g;
  }
  /** A returning human proves who they are with their token and gets their hand and mission back. */
  restoreSeat(seat, token, priv) {
    const p = this.players[seat];
    p.token = token;
    p.cards = priv.cards || [];
    p.mission = priv.mission || null;
    delete p.th; delete p.enc;
    const ids = new Set(p.cards.map(c => c.id));
    this.deck = this.deck.filter(c => !ids.has(c.id));
  }

  /* ---- helpers */
  player(id = null) { return this.players[id ?? this.current]; }
  territory(id) {
    if (!this.territories[id]) throw new GameException('قلمرو نامعتبر است.');
    return this.territories[id];
  }
  ownedIds(pid) { return Object.keys(this.territories).filter(t => this.territories[t].owner === pid); }
  ownedContinents(pid) {
    const out = [];
    for (const [c, members] of Object.entries(MapData.continentMembers())) {
      if (members.every(t => this.territories[t].owner === pid)) out.push(c);
    }
    return out;
  }
  hasEnemyNeighbor(tid, pid) { return MapData.neighbors(tid).some(n => this.territories[n].owner !== pid); }
  reachable(from, pid) {
    const seen = new Set([from]);
    const queue = [from];
    while (queue.length) {
      const cur = queue.shift();
      for (const n of MapData.neighbors(cur)) {
        if (!seen.has(n) && this.territories[n].owner === pid) { seen.add(n); queue.push(n); }
      }
    }
    seen.delete(from);
    return [...seen];
  }
  say(pid, msg) {
    this.log.push({ t: now(), p: pid, m: msg });
    if (this.log.length > 300) this.log = this.log.slice(-300);
  }
  nm(pid) { return '«' + this.players[pid].name + '»'; }
  reinforcementsFor(p) {
    let base = Math.max(3, Math.floor(this.ownedIds(p.id).length / 3));
    for (const c of this.ownedContinents(p.id)) base += CONTINENTS[c].bonus;
    return base;
  }
  startTurn() {
    const p = this.player();
    this.phase = 'draft'; this.conquered = false; this.pendingConquest = null; this.aiActions = 0;
    p.pending = this.reinforcementsFor(p);
    this.say(p.id, `نوبت ${this.nm(p.id)} — ${p.pending} سرباز تازه‌نفس دریافت کرد.`);
  }

  requirePhase(...phases) {
    if (!phases.includes(this.phase)) throw new GameException('این عمل در این مرحله از بازی مجاز نیست.');
  }
  requireIdle() {
    const p = this.player();
    if (this.pendingConquest) throw new GameException('ابتدا سربازان را به قلمرو فتح‌شده منتقل کنید.');
    if (p.pending > 0) throw new GameException(`هنوز ${p.pending} سرباز برای استقرار دارید.`);
    if (this.cards.mustTrade(p)) throw new GameException('کارت‌های شما زیاد است؛ باید ابتدا آن‌ها را مبادله کنید.');
  }

  /* ---- draft */
  place(tid, count) {
    this.requirePhase('draft', 'attack');
    const p = this.player(), t = this.territory(tid);
    if (t.owner !== p.id) throw new GameException('فقط در قلمروهای خودتان می‌توانید سرباز مستقر کنید.');
    if (count < 1 || count > p.pending) throw new GameException('تعداد سرباز نامعتبر است.');
    t.armies += count; p.pending -= count;
    return [{ type: 'place', player: p.id, territory: tid, count }, ...this.checkVictory()];
  }

  trade(cardIds) {
    this.requirePhase('draft', 'attack');
    const p = this.player();
    if (this.phase === 'attack' && !this.cards.mustTrade(p)) throw new GameException('مبادلهٔ کارت فقط در مرحلهٔ استقرار مجاز است.');
    const res = this.cards.trade(p, cardIds);
    p.pending += res.reward;
    p.stats.traded++;
    let bonus = '';
    if (res.bonusTerritory) {
      this.territory(res.bonusTerritory).armies += 2;
      bonus = ' و ۲ سرباز جایزه در ' + MapData.name(res.bonusTerritory);
    }
    this.say(p.id, `${this.nm(p.id)} کارت‌ها را مبادله کرد: ${res.reward} سرباز${bonus}.`);
    return [{ type: 'trade', player: p.id, reward: res.reward, bonus: res.bonusTerritory }];
  }

  endDraft() {
    this.requirePhase('draft');
    this.requireIdle();
    this.phase = 'attack';
    return [{ type: 'phase', phase: 'attack' }];
  }

  /* ---- attack */
  rollDice(n) {
    const r = [];
    for (let i = 0; i < n; i++) r.push(rnd(1, 6));
    return r.sort((a, b) => b - a);
  }

  attack(from, to, dice, blitz = false) {
    this.requirePhase('draft', 'attack', 'fortify');
    this.requireIdle();
    const p = this.player(), a = this.territory(from), d = this.territory(to);
    if (a.owner !== p.id) throw new GameException('باید از قلمرو خودتان حمله کنید.');
    if (d.owner === p.id) throw new GameException('نمی‌توانید به قلمرو خودی حمله کنید.');
    if (!MapData.adjacent(from, to)) throw new GameException('قلمرو هدف مجاور نیست.');
    if (a.armies < 2) throw new GameException('برای حمله حداقل ۲ سرباز لازم است.');
    if (!blitz && (dice < 1 || dice > Math.min(3, a.armies - 1))) throw new GameException('تعداد تاس نامعتبر است.');

    this.phase = 'attack';
    const defender = d.owner;
    let rounds = 0, aLoss = 0, dLoss = 0, conquered = false, last = null;
    do {
      const n = blitz ? Math.min(3, a.armies - 1) : dice;
      const dd = Math.min(2, d.armies);
      const ra = this.rollDice(n), rd = this.rollDice(dd);
      for (let i = 0, m = Math.min(n, dd); i < m; i++) {
        if (ra[i] > rd[i]) { d.armies--; dLoss++; } else { a.armies--; aLoss++; }
      }
      rounds++;
      last = { att: ra, def: rd, dice: n };
      if (d.armies <= 0) { conquered = true; break; }
    } while (blitz && a.armies >= 2);

    const events = [{
      type: 'battle', from, to, attacker: p.id, defender, att: last.att, def: last.def, rounds, aLoss, dLoss, conquered,
    }];
    this.say(p.id, `${this.nm(p.id)} از ${MapData.name(from)} به ${MapData.name(to)} حمله کرد: تلفات مهاجم ${aLoss}، مدافع ${dLoss}.`);
    p.stats.attacks += rounds; p.stats.killed += dLoss; p.stats.lost += aLoss;
    this.player(defender).stats.killed += aLoss;
    this.player(defender).stats.lost += dLoss;
    if (conquered) events.push(...this.conquer(from, to, p, defender, last.dice));
    return events;
  }

  conquer(fromId, toId, p, defender, diceUsed) {
    const a = this.territories[fromId], d = this.territories[toId];
    const events = [];
    const move = Math.min(diceUsed, a.armies - 1);
    d.owner = p.id; d.armies = move; a.armies -= move;
    this.conquered = true;
    p.stats.conquered++;
    this.player(defender).stats.lostLand++;
    this.say(p.id, `${this.nm(p.id)} قلمرو ` + MapData.name(toId) + ' را فتح کرد!');
    events.push({ type: 'conquer', territory: toId, player: p.id, from: fromId, count: move, prev: defender });

    if (!this.ownedIds(defender).length) {
      const loser = this.player(defender);
      loser.alive = false; loser.outTurn = this.turn;
      p.stats.eliminated++;
      p.cards = p.cards.concat(loser.cards);
      loser.cards = [];
      this.missions.onElimination(defender, p.id);
      this.say(p.id, `${this.nm(defender)} از بازی حذف شد!`);
      events.push({ type: 'eliminated', player: defender, by: p.id });
    }
    events.push(...this.checkVictory());
    if (this.phase !== 'over' && a.armies - 1 > 0) this.pendingConquest = { from: fromId, to: toId, max: a.armies - 1 };
    return events;
  }

  occupy(count) {
    this.requirePhase('attack');
    const pc = this.pendingConquest;
    if (!pc) throw new GameException('انتقال سربازی در انتظار نیست.');
    const from = this.territory(pc.from), to = this.territory(pc.to);
    const max = Math.min(pc.max, from.armies - 1);
    if (count < 0 || count > max) throw new GameException('تعداد سرباز نامعتبر است.');
    from.armies -= count; to.armies += count;
    this.pendingConquest = null;
    const events = count > 0 ? [{ type: 'move', from: pc.from, to: pc.to, count, player: this.current }] : [];
    return events.concat(this.checkVictory());
  }

  endAttack() {
    this.requirePhase('attack');
    this.requireIdle();
    this.phase = 'fortify';
    return [{ type: 'phase', phase: 'fortify' }];
  }

  /* ---- fortify / move */
  fortify(from, to, count) {
    this.requirePhase('fortify');
    const p = this.player(), a = this.territory(from), b = this.territory(to);
    if (from === to || a.owner !== p.id || b.owner !== p.id) throw new GameException('انتقال فقط بین دو قلمرو خودی ممکن است.');
    if (!this.reachable(from, p.id).includes(to)) throw new GameException('این دو قلمرو از طریق قلمروهای خودی به هم متصل نیستند.');
    if (count < 1 || count > a.armies - 1) throw new GameException('تعداد سرباز نامعتبر است؛ باید حداقل یک سرباز باقی بماند.');
    a.armies -= count; b.armies += count;
    this.say(p.id, `${this.nm(p.id)} ${count} سرباز را از ` + MapData.name(from) + ' به ' + MapData.name(to) + ' منتقل کرد.');
    const events = [{ type: 'move', from, to, count, player: this.current }, ...this.checkVictory()];
    if (this.phase !== 'over') events.push(...this.endTurn());
    return events;
  }

  move(from, to, count) {
    this.requirePhase('draft', 'attack', 'fortify');
    if (this.pendingConquest) throw new GameException('ابتدا سربازان را به قلمرو فتح‌شده منتقل کنید.');
    const p = this.player(), a = this.territory(from), b = this.territory(to);
    if (a.owner !== p.id || b.owner !== p.id || from === to) throw new GameException('جابجایی فقط بین دو قلمرو خودی ممکن است.');
    if (!MapData.adjacent(from, to)) throw new GameException('این دو قلمرو همسایه نیستند.');
    if (count < 1 || count > a.armies - 1) throw new GameException('تعداد سرباز نامعتبر است؛ باید حداقل یک سرباز باقی بماند.');
    a.armies -= count; b.armies += count;
    this.say(p.id, `${this.nm(p.id)} ${count} سرباز از ` + MapData.name(from) + ' به ' + MapData.name(to) + ' جابجا کرد.');
    return [{ type: 'move', from, to, count, player: p.id }, ...this.checkVictory()];
  }

  endTurn() {
    this.requirePhase('draft', 'attack', 'fortify');
    this.requireIdle();
    const events = [];
    const p = this.player();
    if (this.conquered && p.alive && this.cards.draw(p)) {
      events.push({ type: 'card', player: p.id });
      this.say(p.id, `${this.nm(p.id)} به‌خاطر فتح قلمرو یک کارت گرفت.`);
    }
    const n = this.players.length, prev = this.current;
    do { this.current = (this.current + 1) % n; } while (!this.player().alive);
    if (this.current <= prev) { this.turn++; this.snapshot(); }
    this.startTurn();
    events.push({ type: 'turn', player: this.current, turn: this.turn });
    return events;
  }

  /* ---- victory */
  checkVictory() {
    if (this.phase === 'over') return [];
    const p = this.player();
    const alive = this.players.filter(x => x.alive);
    let winner = null, why = '';
    if (alive.length === 1) { winner = alive[0]; why = 'همهٔ رقبا را نابود کرد'; }
    else if (this.options.win === 'world' && this.ownedIds(p.id).length === Object.keys(this.territories).length) { winner = p; why = 'تمام جهان را فتح کرد'; }
    else if (this.options.win === 'mission' && this.missions.isComplete(p)) { winner = p; why = 'ماموریت مخفی خود را کامل کرد: ' + this.missions.describe(p.mission); }
    if (!winner) return [];
    this.phase = 'over';
    this.winType = this.options.win === 'world' && alive.length > 1 ? 'world' : (alive.length === 1 ? 'last' : 'mission');
    this.winText = why;
    this.endedAt = now();
    this.snapshot();
    this.winner = winner.id;
    this.pendingConquest = null;
    this.say(winner.id, `🏆 ${this.nm(winner.id)} برنده شد — ${why}!`);
    return [{ type: 'win', player: winner.id, reason: why }];
  }

  snapshot() {
    const row = { t: this.turn, v: this.players.map(p => this.ownedIds(p.id).length) };
    const last = this.history[this.history.length - 1];
    if (last && last.t === this.turn) this.history[this.history.length - 1] = row; else this.history.push(row);
    if (this.history.length > 400) this.history = this.history.slice(-400);
  }

  report() {
    if (this.phase !== 'over') throw new GameException('بازی هنوز تمام نشده است.');
    const rows = this.players.map(p => {
      const owned = this.ownedIds(p.id);
      return {
        id: p.id, name: p.name, color: p.color, type: p.type, level: p.level, alive: p.alive, outTurn: p.outTurn,
        winner: p.id === this.winner, territories: owned.length,
        armies: sum(owned.map(t => this.territories[t].armies)), cards: p.cards.length,
        continents: this.ownedContinents(p.id), stats: p.stats,
        mission: p.mission ? this.missions.describe(p.mission) : null,
        missionDone: p.mission ? this.missions.isComplete(p) : null,
      };
    });
    const key = r => [r.winner ? 1 : 0, r.alive ? 1 : 0, r.outTurn || 0, r.territories, r.armies];
    rows.sort((a, b) => {
      const x = key(a), y = key(b);
      for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return y[i] - x[i];
      return 0;
    });
    rows.forEach((r, i) => { r.rank = i + 1; });
    return {
      id: this.id, options: this.options, winner: this.winner, winType: this.winType, winText: this.winText,
      created: this.created, endedAt: this.endedAt, turn: this.turn, players: rows, history: this.history,
      territories: clone(this.territories),
    };
  }

  publicState(seat = null) {
    const over = this.phase === 'over';
    const cur = this.player();
    const players = this.players.map(p => {
      const owned = this.ownedIds(p.id);
      return {
        id: p.id, name: p.name, type: p.type, color: p.color, alive: p.alive, level: p.level, claimed: p.claimed,
        cards: p.cards.length, territories: owned.length,
        armies: sum(owned.map(t => this.territories[t].armies)),
        mission: over && p.mission ? this.missions.describe(p.mission) : null,
      };
    });
    let me = null;
    const mine = seat !== null ? (this.players[seat] || null) : null;
    if (mine && !isAi(mine) && this.phase !== 'lobby') {
      me = {
        cards: mine.cards,
        mission: this.options.win === 'mission' ? this.missions.describe(mine.mission) : null,
        mustTrade: this.cards.mustTrade(mine), canTrade: this.cards.canTrade(mine),
        stars: this.cards.totalStars(mine), stats: mine.stats,
      };
    }
    return clone({
      id: this.id, version: this.version, options: this.options, phase: this.phase, current: this.current, turn: this.turn,
      winner: this.winner, pending: cur.pending, conquered: this.conquered, pendingConquest: this.pendingConquest,
      deck: this.deck.length, nextTrade: this.cards.nextValue(), you: seat, host: this.hostSeat, epoch: this.hostEpoch, players,
      territories: this.territories, continentOwners: this.continentOwners(), me, log: this.log.slice(-80),
    });
  }

  continentOwners() {
    const out = {};
    if (!Object.keys(this.territories).length) return out;
    for (const [c, members] of Object.entries(MapData.continentMembers())) {
      const owners = new Set(members.map(t => this.territories[t].owner));
      out[c] = owners.size === 1 ? [...owners][0] : null;
    }
    return out;
  }
}

/* ------------------------------------------------------------- CardManager */
const SYMBOLS = ['infantry', 'cavalry', 'artillery'];
const SEQUENCE = [4, 6, 8, 10, 12, 15];

class CardManager {
  constructor(game) { this.game = game; }
  static allCards() {
    const deck = MapData.ids().map((tid, i) => ({ id: i, territory: tid, symbol: SYMBOLS[i % 3], stars: i % 3 === 0 ? 2 : 1 }));
    deck.push({ id: 42, territory: null, symbol: 'wild', stars: 2 });
    deck.push({ id: 43, territory: null, symbol: 'wild', stars: 2 });
    return deck;
  }
  buildDeck() {
    const deck = CardManager.allCards();
    shuffle(deck);
    this.game.deck = deck; this.game.discard = [];
  }
  draw(p) {
    if (!this.game.deck.length) { this.game.deck = this.game.discard; this.game.discard = []; shuffle(this.game.deck); }
    const card = this.game.deck.pop();
    if (card !== undefined) p.cards.push(card);
    return card || null;
  }
  isStars() { return this.game.options.cards === 'stars'; }
  threshold() { return this.game.options.starThreshold; }
  totalStars(p) { return sum(p.cards.map(c => c.stars)); }
  mustTrade(p) { return this.isStars() ? this.totalStars(p) >= this.threshold() : p.cards.length >= 5; }
  canTrade(p) { return this.isStars() ? this.totalStars(p) >= this.threshold() : this.findSet(p.cards) !== null; }
  nextValue() {
    const n = this.game.tradeCount;
    return n < SEQUENCE.length ? SEQUENCE[n] : 15 + 5 * (n - 5);
  }
  findSet(cards) {
    const n = cards.length;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) for (let k = j + 1; k < n; k++) {
      const trio = [cards[i], cards[j], cards[k]];
      if (CardManager.validClassicSet(trio)) return trio.map(c => c.id);
    }
    return null;
  }
  static validClassicSet(cards) {
    if (cards.length !== 3) return false;
    const nonWild = cards.map(c => c.symbol).filter(s => s !== 'wild');
    const distinct = new Set(nonWild).size;
    return distinct === 1 || distinct === nonWild.length;
  }
  pickStarCards(p) {
    const cards = [...p.cards].sort((a, b) => b.stars - a.stars);
    let s = 0;
    const ids = [];
    for (const c of cards) { ids.push(c.id); s += c.stars; if (s >= this.threshold()) break; }
    return ids;
  }
  trade(p, ids) {
    ids = [...new Set((ids || []).map(x => parseInt(x, 10)))];
    const selected = p.cards.filter(c => ids.includes(c.id));
    if (selected.length !== ids.length || !selected.length) throw new GameException('کارت‌های انتخاب‌شده معتبر نیستند.');
    let reward, bonusTerritory = null;
    if (this.isStars()) {
      const stars = sum(selected.map(c => c.stars));
      if (stars < this.threshold()) throw new GameException(`مجموع ستاره‌ها باید حداقل ${this.threshold()} باشد.`);
      if (stars - Math.min(...selected.map(c => c.stars)) >= this.threshold()) throw new GameException('کارت اضافی انتخاب کرده‌اید؛ فقط به اندازهٔ لازم کارت بدهید.');
      reward = stars;
    } else {
      if (!CardManager.validClassicSet(selected)) throw new GameException('این سه کارت ترکیب معتبری نیستند (سه کارت هم‌نماد، سه نماد متفاوت یا با جوکر).');
      reward = this.nextValue();
      this.game.tradeCount++;
      for (const c of selected) {
        if (c.territory && this.game.territory(c.territory).owner === p.id) { bonusTerritory = c.territory; break; }
      }
    }
    p.cards = p.cards.filter(c => !ids.includes(c.id));
    this.game.discard.push(...selected);
    return { reward, bonusTerritory };
  }
}

/* ----------------------------------------------------------- MissionManager */
class MissionManager {
  constructor(game) { this.game = game; }
  assign() {
    const pool = [
      { type: 'continents', need: ['as', 'sa'], extra: false },
      { type: 'continents', need: ['as', 'af'], extra: false },
      { type: 'continents', need: ['na', 'af'], extra: false },
      { type: 'continents', need: ['na', 'au'], extra: false },
      { type: 'continents', need: ['eu', 'sa'], extra: true },
      { type: 'continents', need: ['eu', 'au'], extra: true },
      { type: 'territories', count: 24, minArmies: 1 },
      { type: 'territories', count: 18, minArmies: 2 },
    ];
    for (const p of this.game.players) pool.push({ type: 'destroy', target: p.id });
    shuffle(pool);
    for (const p of this.game.players) {
      for (let i = 0; i < pool.length; i++) {
        const m = pool[i];
        if (m.type === 'destroy' && m.target === p.id) continue;
        p.mission = { ...clone(m), done: false };
        pool.splice(i, 1);
        break;
      }
    }
  }
  describe(m) {
    if (!m) return '';
    if (m.type === 'continents') {
      const txt = 'تسخیر کامل ' + m.need.map(c => CONTINENTS[c].name).join(' و ');
      return m.extra ? txt + ' و یک قارهٔ دلخواه دیگر' : txt;
    }
    if (m.type === 'territories') {
      return m.minArmies > 1 ? `تسخیر ${m.count} قلمرو که در هر کدام حداقل ${m.minArmies} سرباز دارید` : `تسخیر ${m.count} قلمرو`;
    }
    if (m.type === 'destroy') return `نابود کردن کامل ارتش «${this.game.players[m.target].name}»`;
    return '';
  }
  isComplete(p) {
    const m = p.mission;
    if (!m || !p.alive) return false;
    if (m.type === 'continents') {
      const owned = this.game.ownedContinents(p.id);
      if (!m.need.every(c => owned.includes(c))) return false;
      return !m.extra || owned.length > m.need.length;
    }
    if (m.type === 'territories') {
      return Object.values(this.game.territories).filter(t => t.owner === p.id && t.armies >= m.minArmies).length >= m.count;
    }
    if (m.type === 'destroy') return !!m.done;
    return false;
  }
  onElimination(victim, killer) {
    for (const p of this.game.players) {
      const m = p.mission;
      if (!m || m.type !== 'destroy' || m.target !== victim) continue;
      if (p.id === killer) p.mission.done = true;
      else p.mission = { type: 'territories', count: 24, minArmies: 1, done: false };
    }
  }
}

/* ---------------------------------------------------------------------- AI */
const Ai = (() => {
  const MAX_ACTIONS = 220;

  function step(g) {
    const p = g.player();
    if (!isAi(p) || g.phase === 'over' || g.phase === 'lobby') throw new GameException('اکنون نوبت هوش مصنوعی نیست.');
    g.aiActions++;
    const panic = g.aiActions > MAX_ACTIONS;
    switch (g.phase) {
      case 'draft': return draftStep(g, p);
      case 'attack': {
        if (g.pendingConquest) return g.occupy(occupyCount(g, p));
        if (g.cards.mustTrade(p)) return tradeStep(g, p);
        if (p.pending > 0) return placeAll(g, p);
        if (panic || (p.level === 'easy' && rnd(1, 100) <= 18)) return g.endAttack();
        const move = pickAttack(g, p);
        if (!move) return g.endAttack();
        return g.attack(move.from, move.to, Math.min(3, g.territory(move.from).armies - 1));
      }
      case 'fortify': {
        if (p.level === 'easy') return g.endTurn();
        const move = pickFortify(g, p);
        return move ? g.fortify(move[0], move[1], move[2]) : g.endTurn();
      }
    }
    throw new GameException('فاز نامعتبر.');
  }

  function draftStep(g, p) {
    if (g.cards.canTrade(p) && (p.cards.length >= 3 || g.cards.isStars())) return tradeStep(g, p);
    if (p.pending > 0) return placeAll(g, p);
    return g.endDraft();
  }
  function tradeStep(g, p) {
    const ids = g.cards.isStars() ? g.cards.pickStarCards(p) : g.cards.findSet(p.cards);
    return g.trade(ids || []);
  }
  function threat(g, tid, pid) {
    let s = 0;
    for (const n of MapData.neighbors(tid)) { const t = g.territories[n]; if (t.owner !== pid) s += t.armies; }
    return s;
  }
  function continentShare(g, tid, pid) {
    const members = MapData.continentMembers()[MapData.continentOf(tid)];
    return members.filter(m => g.territories[m].owner === pid).length / members.length;
  }

  function placeAll(g, p) {
    const owned = g.ownedIds(p.id);
    const border = owned.filter(t => g.hasEnemyNeighbor(t, p.id));
    const targets = border.length ? border : owned;
    const plan = {};
    targets.forEach(t => { plan[t] = 0; });
    if (p.level === 'easy') {
      for (let i = 0; i < p.pending; i++) plan[targets[rnd(0, targets.length - 1)]]++;
    } else {
      let left = p.pending;
      if (p.level === 'hard' && border.length) {
        const stage = stagingTerritory(g, p, border);
        if (stage) { const n = Math.ceil(left * 0.75); plan[stage] += n; left -= n; }
      }
      for (let i = 0; i < left; i++) {
        let best = null, bestScore = -Infinity;
        for (const tid of targets) {
          const score = threat(g, tid, p.id) * 0.6 - (g.territories[tid].armies + plan[tid]) + continentShare(g, tid, p.id) * 4 + rnd(0, 15) / 10;
          if (score > bestScore) { bestScore = score; best = tid; }
        }
        plan[best]++;
      }
    }
    const events = [];
    for (const [tid, n] of Object.entries(plan)) {
      if (n > 0 && g.phase !== 'over') events.push(...g.place(tid, n));
    }
    return events;
  }

  function stagingTerritory(g, p, border) {
    let best = null, bestScore = -Infinity;
    for (const fid of border) {
      const a = g.territories[fid].armies + p.pending;
      for (const tid of MapData.neighbors(fid)) {
        if (g.territories[tid].owner === p.id) continue;
        const score = attackScore(g, p, tid, a);
        if (score > bestScore) { bestScore = score; best = fid; }
      }
    }
    return best;
  }

  function attackScore(g, p, tid, a) {
    const t = g.territories[tid];
    let score = (a - t.armies) + (t.armies === 1 ? 2 : 0) + rnd(0, 10) / 10;
    if (p.level === 'easy') return score;
    const cont = MapData.continentOf(tid);
    const missing = MapData.continentMembers()[cont].filter(m => g.territories[m].owner !== p.id).length;
    if (missing === 1) score += 4;
    const mission = p.mission;
    if (mission && mission.type === 'destroy' && t.owner === mission.target) score += 3;
    if (mission && mission.type === 'continents' && mission.need.includes(cont)) score += 2;
    if (p.level === 'hard') {
      if (g.ownedIds(t.owner).length === 1) score += 5;
      score += CONTINENTS[cont].bonus * 0.3;
    }
    return score;
  }

  function pickAttack(g, p) {
    const cands = [];
    for (const fid of g.ownedIds(p.id)) {
      const a = g.territories[fid].armies;
      if (a < 2) continue;
      for (const tid of MapData.neighbors(fid)) {
        const t = g.territories[tid];
        if (t.owner === p.id) continue;
        let ok;
        if (p.level === 'easy') ok = a > t.armies;
        else if (p.level === 'hard') ok = a >= 3 && a >= t.armies + 1 && a >= t.armies * 1.3;
        else ok = a >= t.armies + 2;
        if (ok) cands.push({ from: fid, to: tid, score: attackScore(g, p, tid, a) });
      }
    }
    if (!cands.length) return null;
    if (p.level === 'easy') return cands[rnd(0, cands.length - 1)];
    cands.sort((x, y) => y.score - x.score);
    return cands[0];
  }

  function occupyCount(g, p) {
    const pc = g.pendingConquest;
    const max = Math.min(pc.max, g.territory(pc.from).armies - 1);
    if (p.level === 'easy') return rnd(0, max);
    if (!g.hasEnemyNeighbor(pc.from, p.id)) return max;
    return g.hasEnemyNeighbor(pc.to, p.id) ? Math.floor(max / 2) : 0;
  }

  function pickFortify(g, p) {
    let best = null, bestGain = 0;
    for (const fid of g.ownedIds(p.id)) {
      const t = g.territories[fid];
      if (t.armies < 2 || g.hasEnemyNeighbor(fid, p.id)) continue;
      for (const tid of g.reachable(fid, p.id)) {
        if (!g.hasEnemyNeighbor(tid, p.id)) continue;
        const gain = t.armies - 1 + threat(g, tid, p.id);
        if (gain > bestGain) { bestGain = gain; best = [fid, tid, t.armies - 1]; }
      }
    }
    return best;
  }

  return { step };
})();

/* ----------------------------------------------------------------- Storage */
const Storage = (() => {
  const P = 'risk_game_';
  let Storage;
  const ok = id => /^[a-f0-9]{12}$/.test(id);
  const get = k => { try { return localStorage.getItem(k); } catch { return null; } };
  Storage = {
    newId: () => hex(6),
    valid: ok,
    exists: id => ok(id) && get(P + id) !== null,
    read(id) {
      if (!ok(id)) throw new GameException('شناسه بازی نامعتبر است.');
      const raw = get(P + id);
      if (raw === null) throw new GameException('بازی پیدا نشد.');
      try { return JSON.parse(raw); } catch { throw new GameException('فایل بازی خراب است.'); }
    },
    write(id, data) {
      try { localStorage.setItem(P + id, JSON.stringify(data)); localStorage.setItem(P + id + '_t', String(Date.now())); }
      catch { throw new GameException('ذخیره‌سازی مرورگر پر است؛ بازی‌های قدیمی را پاک کنید.'); }
    },
    delete(id) { if (ok(id)) { localStorage.removeItem(P + id); localStorage.removeItem(P + id + '_t'); } },
    summarize(d, updated) {
      const w = d.winner !== null && d.winner !== undefined ? d.players[d.winner] : null;
      return {
        id: d.id, created: d.created || 0, updated, turn: d.turn || 1,
        over: d.phase === 'over', win: (d.options && d.options.win) || 'world', phase: d.phase || 'lobby',
        winner: w ? w.name : null, winColor: w ? w.color : null, winType: d.winType || null, endedAt: d.endedAt || 0,
        players: (d.players || []).map(p => ({ name: p.name, color: p.color, type: p.type, alive: p.alive, claimed: p.claimed !== false })),
      };
    },
    listGames(limit = 60) {
      const rows = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || !k.startsWith(P) || k.endsWith('_t')) continue;
        let d;
        try { d = JSON.parse(localStorage.getItem(k)); } catch { continue; }
        if (!d || !d.id) continue;
        rows.push(Storage.summarize(d, Math.floor(Number(get(k + '_t') || 0) / 1000)));
      }
      rows.sort((a, b) => b.updated - a.updated);
      return rows.slice(0, limit);
    },
    /* Encrypted copies of games hosted by someone else (every guest keeps one). */
    readBackup(id) { try { return ok(id) ? JSON.parse(get('risk_backup_' + id)) : null; } catch { return null; } },
    writeBackup(id, b) { try { localStorage.setItem('risk_backup_' + id, JSON.stringify(b)); } catch { /* storage full: skip */ } },
    deleteBackup(id) { if (ok(id)) localStorage.removeItem('risk_backup_' + id); },
    listBackups() {
      const rows = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || !k.startsWith('risk_backup_')) continue;
        try { const b = JSON.parse(localStorage.getItem(k)); if (b && b.data && b.data.id) rows.push({ ...Storage.summarize(b.data, Math.floor((b.t || 0) / 1000)), backup: true }); } catch { /* skip */ }
      }
      return rows;
    },
  };
  return Storage;
})();

/* -------------------------------------------------- request handler (api.php) */
function view(g, seat, since) {
  return { ok: true, state: g.publicState(seat), events: g.eventsSince(since), seq: g.evSeq, seat };
}

/** Same contract as api.php: takes the request body, returns the JSON response. */
function handle(inp) {
  try {
    const action = String(inp.action || '');
    const id = String(inp.id || '');
    const token = String(inp.token || '');
    switch (action) {
      case 'map': return { ok: true, map: MapData.clientPayload() };
      case 'info': return { ok: true, ips: [], port: 0 };
      case 'list': return { ok: true, games: Storage.listGames() };
      case 'create': {
        const gid = Storage.newId();
        const game = Game.create(gid, inp.options || {}, inp.players || []);
        Storage.write(gid, game.toArray());
        const res = view(game, 0, game.evSeq);
        res.token = game.players[0].token;
        return res;
      }
      case 'state': {
        const game = Game.fromArray(Storage.read(id));
        const seat = game.seatByToken(token);
        if (inp.version !== undefined && parseInt(inp.version, 10) === game.version && (inp.seat ?? null) === seat) return { ok: true, unchanged: true };
        const since = inp.since !== undefined ? parseInt(inp.since, 10) : game.evSeq;
        return view(game, seat, since);
      }
      case 'report': return { ok: true, report: Game.fromArray(Storage.read(id)).report() };
      case 'delete': {
        const game = Game.fromArray(Storage.read(id));
        if (game.seatByToken(token) !== game.hostSeat) throw new GameException('فقط میزبان می‌تواند بازی را حذف کند.');
        Storage.delete(id);
        return { ok: true };
      }
    }

    const game = Game.fromArray(Storage.read(id));
    let seat = game.seatByToken(token);
    const since = inp.since !== undefined ? parseInt(inp.since, 10) : game.evSeq;
    let extra = {};
    const save = () => { game.version++; Storage.write(id, game.toArray()); };

    if (action === 'rename') {
      if (seat === null) throw new GameException('شما بازیکن این بازی نیستید.');
      game.rename(seat, inp.seat !== undefined ? parseInt(inp.seat, 10) : seat, String(inp.name || ''), inp.level !== undefined && inp.level !== null ? String(inp.level) : null);
      save();
      return view(game, seat, since);
    }
    if (game.phase === 'lobby') {
      if (action === 'join') {
        const p = game.join(String(inp.name || ''));
        seat = p.id; extra = { token: p.token };
      } else if (action === 'start') {
        if (seat !== game.hostSeat) throw new GameException('فقط میزبان می‌تواند بازی را شروع کند.');
        game.start(!!inp.fillAi);
        game.record([{ type: 'turn', player: game.current, turn: 1 }]);
      } else throw new GameException('بازی هنوز شروع نشده است.');
      save();
      return { ...view(game, seat, since), ...extra };
    }
    if (action === 'to_ai') {
      if (seat !== game.hostSeat) throw new GameException('فقط میزبان می‌تواند بازیکن را به ربات تبدیل کند.');
      game.toAi(parseInt(inp.seat ?? -1, 10));
      save();
      return view(game, seat, since);
    }
    if (game.phase === 'over') throw new GameException('بازی تمام شده است.');
    if (seat === null) throw new GameException('شما بازیکن این بازی نیستید.');
    const cur = game.player();
    let events;
    if (action === 'ai_step') {
      if (parseInt(inp.version ?? -1, 10) !== game.version) throw new GameException('stale', 409);
      events = Ai.step(game);
    } else {
      if (isAi(cur) || cur.id !== seat) throw new GameException('اکنون نوبت شما نیست.');
      const n = k => parseInt(inp[k] ?? 0, 10) || 0;
      switch (action) {
        case 'place': events = game.place(String(inp.territory || ''), n('count')); break;
        case 'trade': events = game.trade(Array.isArray(inp.cards) ? inp.cards : []); break;
        case 'end_draft': events = game.endDraft(); break;
        case 'attack': events = game.attack(String(inp.from || ''), String(inp.to || ''), parseInt(inp.dice ?? 1, 10) || 1, !!inp.blitz); break;
        case 'occupy': events = game.occupy(n('count')); break;
        case 'end_attack': events = game.endAttack(); break;
        case 'fortify': events = game.fortify(String(inp.from || ''), String(inp.to || ''), n('count')); break;
        case 'move': events = game.move(String(inp.from || ''), String(inp.to || ''), n('count')); break;
        case 'end_turn': events = game.endTurn(); break;
        default: throw new GameException('عمل ناشناخته.');
      }
    }
    game.record(events);
    save();
    return view(game, seat, since);
  } catch (e) {
    if (e instanceof GameException) return { ok: false, error: e.message, stale: e.code === 409 };
    console.error(e);
    return { ok: false, error: 'خطای داخلی.' };
  }
}

/* ---- host migration helpers used by net.js */
function restoreSeat(id, seat, token, priv) {
  const g = Game.fromArray(Storage.read(id));
  g.restoreSeat(seat, token, priv);
  Storage.write(id, g.toArray());
}
function promote(id, backup, mySeat) {
  const g = Game.promote(backup.data, mySeat);
  Storage.write(id, g.toArray());
  return g.version;
}
/** Read-only view of a backup (used when the host is unreachable): the caller's own hand may be supplied. */
function backupState(data, seat, priv) {
  const g = Game.fromArray(data);
  if (seat !== null && priv) g.restoreSeat(seat, g.players[seat].token, priv);
  return { ok: true, state: g.publicState(seat), events: [], seq: g.evSeq, seat, offline: true };
}
function backupReport(data) { return { ok: true, report: Game.fromArray(data).report() }; }
function localEpoch(id) { try { return Storage.read(id).hostEpoch || 0; } catch { return 0; } }
function needsRestore(id) { try { return Storage.read(id).players.some(p => p.th); } catch { return false; } }

(typeof window !== 'undefined' ? window : globalThis).RiskEngine = { handle, Game, Ai, MapData, Storage, GameException, PALETTE, restoreSeat, promote, backupState, backupReport, localEpoch, needsRestore };
})();
