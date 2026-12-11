/* Sprite atlas helper. The atlases (one per player colour) and sprites.json are produced by
   tools/build_sprites.py from the generated units.png / fx.png sheets.
   Every sprite is anchored at its feet (bottom centre) so frames of an animation line up. */
(() => {
'use strict';

const NS = 'http://www.w3.org/2000/svg';
const Spr = { meta: null, W: 0, H: 0, imgs: {}, ready: false, K: 0.36 };
const key = color => color.slice(1).toLowerCase();

Spr.init = async colors => {
  try {
    if (!Spr.meta) {
      const r = await fetch('assets/img/sprites/atlas/sprites.json');
      if (!r.ok) return;
      const j = await r.json();
      Spr.meta = j.sprites; Spr.W = j.width; Spr.H = j.height;
    }
    await Promise.all([...new Set(colors)].map(c => new Promise(res => {
      const k = key(c);
      if (Spr.imgs[k]) return res();
      const im = new Image();
      im.onload = () => { Spr.imgs[k] = im.src; res(); };
      im.onerror = () => res();
      im.src = `assets/img/sprites/atlas/${k}.png`;
    })));
    Spr.ready = Object.keys(Spr.imgs).length > 0;
  } catch { /* sprites are optional: the game falls back to vector soldiers */ }
};

Spr.has = color => Spr.ready && !!Spr.imgs[key(color)];
Spr.any = () => '#' + Object.keys(Spr.imgs)[0];
Spr.size = name => Spr.meta && Spr.meta[name];

/** Creates a sprite inside `parent`; returns a controller {g,set,setFlip,cycle,stop}. */
Spr.make = (parent, name, color, { k = Spr.K, flip = 1 } = {}) => {
  const url = Spr.imgs[key(color)] || Spr.imgs[Object.keys(Spr.imgs)[0]];
  const g = document.createElementNS(NS, 'g');
  const inner = document.createElementNS(NS, 'g');
  const svg = document.createElementNS(NS, 'svg');
  const img = document.createElementNS(NS, 'image');
  img.setAttribute('href', url);
  img.setAttribute('width', Spr.W);
  img.setAttribute('height', Spr.H);
  svg.appendChild(img); inner.appendChild(svg); g.appendChild(inner); parent.appendChild(g);
  const s = { g, k, name: null, timer: null };
  s.set = n => {
    const m = Spr.meta[n];
    if (!m) return;
    s.name = n;
    svg.setAttribute('viewBox', `${m.x} ${m.y} ${m.w} ${m.h}`);
    svg.setAttribute('x', (-m.ax * k).toFixed(1));
    svg.setAttribute('y', (-m.ay * k).toFixed(1));
    svg.setAttribute('width', (m.w * k).toFixed(1));
    svg.setAttribute('height', (m.h * k).toFixed(1));
  };
  s.setFlip = f => inner.setAttribute('transform', f < 0 ? 'scale(-1,1)' : '');
  s.stop = () => { clearInterval(s.timer); s.timer = null; };
  s.cycle = (names, ms) => {
    s.stop();
    let i = 0;
    s.set(names[0]);
    s.timer = setInterval(() => s.set(names[++i % names.length]), ms);
  };
  s.set(name);
  s.setFlip(flip);
  return s;
};

/** HTML for a fixed-height icon taken from the atlas (used by cards and modals). */
Spr.iconK = (name, k, color) => {
  const m = Spr.meta && Spr.meta[name];
  if (!Spr.ready || !m) return '';
  const url = (color && Spr.imgs[key(color)]) || Spr.imgs[Object.keys(Spr.imgs)[0]];
  return `<span class="spr-icon" style="width:${(m.w * k).toFixed(1)}px;height:${(m.h * k).toFixed(1)}px;background:url(${url}) -${(m.x * k).toFixed(1)}px -${(m.y * k).toFixed(1)}px / ${(Spr.W * k).toFixed(1)}px ${(Spr.H * k).toFixed(1)}px no-repeat"></span>`;
};
Spr.icon = (name, h = 56, color) => {
  const m = Spr.meta && Spr.meta[name];
  return m ? Spr.iconK(name, h / m.h, color) : '';
};

window.Spr = Spr;
})();
