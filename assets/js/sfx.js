/* Sound effects: every sound is synthesised with the Web Audio API (no files needed).
   A real recording dropped into assets/audio/<name>.mp3|ogg|wav automatically replaces the synthesised one. */
(() => {
'use strict';

const store = {
  get: k => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } },
};

const Sfx = { enabled: store.get('risk_snd') !== '0', volume: 0.8, ctx: null, master: null, buffers: {}, cfg: {}, active: {}, noiseBuf: null };

function ctx() {
  if (!Sfx.ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    Sfx.ctx = new AC();
    Sfx.master = Sfx.ctx.createGain();
    Sfx.master.gain.value = Sfx.volume;
    const comp = Sfx.ctx.createDynamicsCompressor();
    Sfx.master.connect(comp);
    comp.connect(Sfx.ctx.destination);
    const len = Sfx.ctx.sampleRate * 1.5;
    Sfx.noiseBuf = Sfx.ctx.createBuffer(1, len, Sfx.ctx.sampleRate);
    const d = Sfx.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  }
  if (Sfx.ctx.state === 'suspended') Sfx.ctx.resume();
  return Sfx.ctx;
}

/* ---- low-level voices ------------------------------------------------ */
function tone(c, t, { type = 'sine', f = 440, to = null, dur = 0.3, vol = 0.3, delay = 0, lp = null, attack = 0.005 }) {
  const o = c.createOscillator(), g = c.createGain();
  o.type = type;
  const s = t + delay;
  o.frequency.setValueAtTime(f, s);
  if (to) o.frequency.exponentialRampToValueAtTime(Math.max(to, 1), s + dur);
  g.gain.setValueAtTime(0.0001, s);
  g.gain.exponentialRampToValueAtTime(vol, s + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, s + dur);
  let node = o;
  if (lp) { const fl = c.createBiquadFilter(); fl.type = 'lowpass'; fl.frequency.value = lp; o.connect(fl); node = fl; }
  node.connect(g);
  g.connect(Sfx.master);
  o.start(s);
  o.stop(s + dur + 0.05);
}

function noise(c, t, { dur = 0.2, vol = 0.3, delay = 0, type = 'lowpass', f = 1000, to = null, q = 1 }) {
  const src = c.createBufferSource(), fl = c.createBiquadFilter(), g = c.createGain();
  src.buffer = Sfx.noiseBuf;
  fl.type = type; fl.Q.value = q;
  const s = t + delay;
  fl.frequency.setValueAtTime(f, s);
  if (to) fl.frequency.exponentialRampToValueAtTime(Math.max(to, 20), s + dur);
  g.gain.setValueAtTime(0.0001, s);
  g.gain.exponentialRampToValueAtTime(vol, s + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0001, s + dur);
  src.connect(fl); fl.connect(g); g.connect(Sfx.master);
  src.start(s, Math.random() * 0.5);
  src.stop(s + dur + 0.05);
}

/* ---- the sound palette ------------------------------------------------ */
const P = (o, f) => f * (o.pitch || 1);
const SOUNDS = {
  click: (c, t) => tone(c, t, { type: 'sine', f: 1100, to: 700, dur: 0.05, vol: 0.12 }),
  tick: (c, t) => tone(c, t, { type: 'sine', f: 1400, dur: 0.03, vol: 0.07 }),
  error: (c, t) => tone(c, t, { type: 'square', f: 180, to: 120, dur: 0.18, vol: 0.12, lp: 600 }),
  place: (c, t, o) => {
    noise(c, t, { dur: 0.12, vol: 0.5, f: 420 });
    tone(c, t, { type: 'square', f: P(o, 190), to: 85, dur: 0.1, vol: 0.18, lp: 700 });
    tone(c, t, { f: P(o, 1900), dur: 0.06, vol: 0.1, delay: 0.02 });
  },
  march: (c, t, o) => { for (let i = 0; i < 5; i++) noise(c, t, { dur: 0.07, vol: 0.2, type: 'bandpass', f: P(o, 260) + (i % 2) * 40, q: 1.5, delay: i * 0.15 }); },
  clash: (c, t, o) => {
    // a "shing": rising metallic scrape, then a ringing blade with inharmonic partials
    noise(c, t, { dur: 0.16, vol: 0.32, type: 'bandpass', f: 1800, to: 7500, q: 5 });
    noise(c, t, { dur: 0.05, vol: 0.5, type: 'highpass', f: 5000, delay: 0.13 });
    [1760, 2637, 3951, 5230].forEach((f, i) => tone(c, t, { type: 'sine', f: P(o, f), dur: 0.9 - i * 0.15, vol: 0.12 / (1 + i * 0.5), delay: 0.13 }));
    tone(c, t, { f: 150, to: 60, dur: 0.1, vol: 0.2, delay: 0.13 });
  },
  boom: (c, t, o) => {
    noise(c, t, { dur: 0.95, vol: o.vol || 0.9, f: 2600, to: 60 });
    tone(c, t, { f: 95, to: 30, dur: 0.85, vol: (o.vol || 0.9) * 0.9 });
  },
  dice: (c, t) => { let d = 0; for (let i = 0; i < 8; i++) { noise(c, t, { dur: 0.025, vol: 0.28, type: 'highpass', f: 1800, delay: d }); d += 0.05 + Math.random() * 0.05; } },
  thud: c => { const t = c.currentTime; tone(c, t, { f: 125, to: 45, dur: 0.25, vol: 0.6 }); noise(c, t, { dur: 0.1, vol: 0.3, f: 300 }); },
  lose1: (c, t, o) => tone(c, t, { type: 'sawtooth', f: P(o, 330), to: 100, dur: 0.4, vol: 0.18, lp: 900 }),
  alarm: c => {
    const t = c.currentTime;
    for (let i = 0; i < 2; i++) {
      tone(c, t, { type: 'sawtooth', f: 392, dur: 0.22, vol: 0.2, lp: 1300, delay: i * 0.5 });
      tone(c, t, { type: 'sawtooth', f: 294, dur: 0.3, vol: 0.2, lp: 1100, delay: i * 0.5 + 0.22 });
    }
  },
  hitMe: c => {
    const t = c.currentTime;
    noise(c, t, { dur: 0.7, vol: 0.8, f: 2000, to: 70 });
    tone(c, t, { f: 80, to: 30, dur: 0.7, vol: 0.8 });
    tone(c, t, { type: 'sawtooth', f: 196, dur: 0.9, vol: 0.14, lp: 700, delay: 0.1 });
    tone(c, t, { type: 'sawtooth', f: 233, dur: 0.9, vol: 0.12, lp: 700, delay: 0.1 });
  },
  hitEnemy: c => {
    const t = c.currentTime;
    SOUNDS.clash(c, t, {});
    tone(c, t, { f: 1568, dur: 0.3, vol: 0.18, delay: 0.1 });
    tone(c, t, { f: 2093, dur: 0.3, vol: 0.14, delay: 0.17 });
  },
  flag: (c, t, o) => { tone(c, t, { type: 'triangle', f: P(o, 660), dur: 0.22, vol: 0.22 }); tone(c, t, { type: 'triangle', f: P(o, 880), dur: 0.4, vol: 0.22, delay: 0.15 }); },
  fanfare: c => {
    const t = c.currentTime, n = [523, 659, 784, 1047];
    n.forEach((f, i) => tone(c, t, { type: 'sawtooth', f, dur: i === 3 ? 0.9 : 0.16, vol: 0.2, lp: 2600, delay: i * 0.13 }));
    [523, 659, 784].forEach(f => tone(c, t, { type: 'triangle', f, dur: 1, vol: 0.14, delay: 0.52 }));
    noise(c, t, { dur: 0.5, vol: 0.12, type: 'highpass', f: 5000, delay: 0.5 });
  },
  grief: c => {
    const t = c.currentTime;
    tone(c, t, { f: 110, dur: 2.4, vol: 0.4 });
    tone(c, t, { f: 164, dur: 2, vol: 0.2 });
    tone(c, t, { f: 227, dur: 1.6, vol: 0.14 });
    tone(c, t, { type: 'sawtooth', f: 220, to: 98, dur: 1.5, vol: 0.18, lp: 520 });
    noise(c, t, { dur: 1.2, vol: 0.25, f: 900, to: 60 });
  },
  kill: c => {
    const t = c.currentTime;
    tone(c, t, { f: 523, to: 1046, dur: 0.3, vol: 0.2 });
    SOUNDS.clash(c, t + 0.05, {});
  },
  defeat: c => {
    const t = c.currentTime;
    [392, 349, 311, 262].forEach((f, i) => tone(c, t, { type: 'sawtooth', f, dur: 0.6, vol: 0.2, lp: 800, delay: i * 0.42 }));
    tone(c, t, { f: 65, dur: 2.4, vol: 0.45, delay: 0.2 });
  },
  victory: c => {
    const t = c.currentTime, seq = [523, 659, 784, 1047, 784, 1047, 1319];
    seq.forEach((f, i) => tone(c, t, { type: 'sawtooth', f, dur: i === seq.length - 1 ? 1.4 : 0.2, vol: 0.2, lp: 3000, delay: i * 0.17 }));
    [523, 659, 784, 1047].forEach(f => tone(c, t, { type: 'triangle', f, dur: 1.6, vol: 0.13, delay: 1.2 }));
    for (let i = 0; i < 6; i++) tone(c, t, { f: 2000 + Math.random() * 2500, dur: 0.15, vol: 0.06, delay: 1.2 + i * 0.12 });
  },
  bell: c => {
    const t = c.currentTime;
    [880, 2217, 2640].forEach((f, i) => tone(c, t, { f, dur: 1.4 - i * 0.3, vol: 0.28 / (i + 1) }));
  },
  card: c => noise(c, c.currentTime, { dur: 0.12, vol: 0.3, type: 'bandpass', f: 4200, q: 0.6 }),
  coin: c => { const t = c.currentTime; tone(c, t, { f: 1760, dur: 0.2, vol: 0.2 }); tone(c, t, { f: 2349, dur: 0.35, vol: 0.2, delay: 0.09 }); },
};

/* ---- public API -------------------------------------------------------- */
Sfx.play = (name, opts = {}) => {
  if (!Sfx.enabled) return;
  const c = ctx();
  if (!c) return;
  const buf = Sfx.buffers[name];
  if (buf) {
    // A recording may be much longer than the animation it accompanies, so only the configured slice
    // (start/duration in sounds.json) is played, with a short fade-out instead of a hard cut.
    const cf = Sfx.cfg[name] || {};
    const rate = opts.pitch || 1;
    const start = Math.min(Math.max(cf.start || 0, 0), Math.max(buf.duration - 0.02, 0));
    const len = Math.min(cf.duration > 0 ? cf.duration : buf.duration, buf.duration - start);
    const real = len / rate;
    const vol = (cf.volume ?? 1) * (opts.vol ?? 1);
    const fade = Math.min(cf.fade ?? 0.06, real / 2);
    const now = c.currentTime;
    const src = c.createBufferSource(), g = c.createGain();
    src.buffer = buf;
    src.playbackRate.value = rate;
    g.gain.setValueAtTime(vol, now);
    if (fade > 0) { g.gain.setValueAtTime(vol, now + real - fade); g.gain.linearRampToValueAtTime(0.0001, now + real); }
    src.connect(g); g.connect(Sfx.master);
    if (cf.overlap === false && Sfx.active[name]) Sfx.active[name](now);
    Sfx.active[name] = at => { try { g.gain.cancelScheduledValues(at); g.gain.setValueAtTime(g.gain.value, at); g.gain.linearRampToValueAtTime(0.0001, at + 0.04); src.stop(at + 0.05); } catch { /* already ended */ } };
    src.start(now, start, len);
    src.stop(now + real + 0.02);
    return;
  }
  const fn = SOUNDS[name];
  if (fn) fn(c, c.currentTime, opts);
};

Sfx.after = (ms, name, opts) => setTimeout(() => Sfx.play(name, opts), ms);

Sfx.setEnabled = on => { Sfx.enabled = on; store.set('risk_snd', on ? '1' : '0'); if (on) Sfx.play('click'); };

Sfx.unlock = () => { if (Sfx.enabled) ctx(); };

/* Real recordings (optional). */
Sfx.loadFiles = async () => {
  try {
    const r = window.Net ? await Net.call({ action: 'sounds' })
      : await (await fetch('api.php', { method: 'POST', cache: 'no-store', body: JSON.stringify({ action: 'sounds' }) })).json();
    const c = ctx();
    if (!r.ok || !c) return;
    Sfx.cfg = r.config || {};
    await Promise.all(Object.entries(r.files).map(async ([name, file]) => {
      try {
        const res = await fetch('assets/audio/' + file);
        Sfx.buffers[name] = await c.decodeAudioData(await res.arrayBuffer());
      } catch { /* keep the synthesised version */ }
    }));
  } catch { /* ignore */ }
};

window.Sfx = Sfx;
document.addEventListener('pointerdown', Sfx.unlock);
document.addEventListener('keydown', Sfx.unlock);
})();
