// Node smoke test + tournament for the browser engine (assets/js/engine.js).
//   node tests/engine.test.mjs            -> full simulation of every option combination
//   node tests/engine.test.mjs tour easy,medium,hard 40 world
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const store = new Map();
const ctx = { console, crypto: globalThis.crypto, localStorage: {
  getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k),
  key: i => [...store.keys()][i] ?? null, get length() { return store.size; } } };
ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext(readFileSync(new URL('../assets/js/engine.js', import.meta.url), 'utf8'), ctx);
const { Game, Ai } = ctx.RiskEngine;

const levels = ['easy', 'medium', 'hard'];
function play(cfg, opts, roundtrip) {
  let g = Game.create('aaaaaaaaaaaa', opts, cfg);
  g.players[0].type = 'ai';
  g.start();
  let steps = 0;
  while (g.phase !== 'over' && steps < 15000) {
    g.record(Ai.step(g));
    if (roundtrip) g = Game.fromArray(g.toArray());
    steps++;
  }
  g.publicState(0);
  if (g.phase === 'over') g.report();
  return { g, steps };
}

if (process.argv[2] === 'tour') {
  const lv = (process.argv[3] || 'easy,medium,hard').split(',');
  const games = +process.argv[4] || 40, win = process.argv[5] || 'world';
  const wins = Object.fromEntries([...new Set(lv)].map(l => [l, 0])); wins.unfinished = 0;
  for (let r = 0; r < games; r++) {
    const cfg = lv.map((_, i) => ({ type: 'ai', level: lv[(i + r) % lv.length] }));
    const { g } = play(cfg, { win }, false);
    g.phase === 'over' ? wins[g.players[g.winner].level]++ : wins.unfinished++;
  }
  console.log(JSON.stringify({ levels: lv, win, games, wins }));
} else {
  let fail = 0;
  for (const n of [2, 3, 4, 6]) for (const w of ['world', 'mission']) for (const c of ['classic', 'stars']) {
    const cfg = Array.from({ length: n }, (_, i) => ({ type: 'ai', level: levels[i % 3] }));
    try {
      const { g, steps } = play(cfg, { win: w, cards: c }, true);
      console.log(`n=${n} ${w.padEnd(7)} ${c.padEnd(7)} -> ${g.phase} after ${steps} steps, turn ${g.turn}, winner=${g.winner}`);
      if (g.phase !== 'over') fail++;
    } catch (e) { console.log(`ERR n=${n} ${w} ${c}: ${e.message}`); fail++; }
  }
  console.log(fail ? `FAILED (${fail})` : 'ALL OK');
  process.exit(fail ? 1 : 0);
}
