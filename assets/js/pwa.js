/* PWA glue: service worker registration and the "install app" button (static build only). */
(() => {
'use strict';

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => { /* offline support is optional */ }));
}

let deferred = null;
const btn = () => document.getElementById('installBtn');

window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  deferred = e;
  if (btn()) btn().classList.remove('hidden');
});
window.addEventListener('appinstalled', () => { deferred = null; if (btn()) btn().classList.add('hidden'); });

document.addEventListener('DOMContentLoaded', () => {
  const b = btn();
  if (!b) return;
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  if (standalone) return;
  if (ios) b.classList.remove('hidden');     // iOS has no install prompt API; show the manual hint instead
  b.onclick = async () => {
    if (deferred) {
      deferred.prompt();
      await deferred.userChoice;
      deferred = null;
      b.classList.add('hidden');
    } else if (ios) {
      alert('برای نصب: دکمهٔ Share (اشتراک‌گذاری) را بزنید و «Add to Home Screen» را انتخاب کنید.');
    }
  };
});
})();
