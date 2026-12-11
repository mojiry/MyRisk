/* Anonymous usage counts (GoatCounter): only event names are sent — never names, text, room codes or game data.
   Loaded late and asynchronously so a blocked/unreachable stats server never slows or breaks the game.
   Disabled on localhost and whenever window.RISK_STATS_URL is empty. */
(() => {
'use strict';

const URL = window.RISK_STATS_URL || '';
const off = !URL || ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
const KEY = 'risk_stats_q';
const MAX = 50;
const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; } };
const save = q => { try { localStorage.setItem(KEY, JSON.stringify(q.slice(-MAX))); } catch { /* ignore */ } };

let ready = false;
const send = name => {
  try { window.goatcounter.count({ path: 'event/' + name, title: name, event: true }); return true; } catch { return false; }
};
const flush = () => {
  if (!ready || !navigator.onLine) return;
  const q = load();
  save([]);
  q.forEach(n => { if (!send(n)) save(load().concat(n)); });
};

window.Stats = {
  ev(name) {
    if (off) return;
    save(load().concat(String(name).replace(/[^a-z0-9_\-]/gi, '').slice(0, 40)));
    flush();
  },
};
if (off) return;

window.addEventListener('online', flush);
setTimeout(() => {
  const s = document.createElement('script');
  s.async = true;
  s.dataset.goatcounter = URL;
  s.dataset.goatcounterSettings = JSON.stringify({ no_onload: true });
  s.src = 'assets/js/vendor/count.js';
  s.onload = () => { ready = true; flush(); };
  document.head.appendChild(s);
}, 4000);

const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
window.Stats.ev(standalone ? 'open-installed' : 'open-web');
window.addEventListener('appinstalled', () => window.Stats.ev('install'));
})();
