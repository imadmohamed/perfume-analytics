'use strict';
// What a phone shows while the shop's server restarts: the opening animation in a loop, until the shop answers again.
// A dead server cannot send a page, so each phone keeps this one from an earlier visit (a service worker). It stores nothing else.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const STORE = path.join(__dirname, '../../public/store');
let html = null;
function page() {
  if (html) return html;
  const film = fs.readFileSync(path.join(STORE, 'intro-play.js'), 'utf8');
  return (html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Ceylon Dusk</title><meta name="theme-color" content="#23211C"><style>
html,body{margin:0;height:100%;background:#23211C}
#intro{position:fixed;inset:0;overflow:hidden;background:radial-gradient(circle at 50% 46.6%,#4B463F 0,#37332D 24%,#2B2924 52%,#23211C 82%) #23211C}
#intro .lt{position:absolute;inset:0;background:#F5EFE6;opacity:0}#intro .st{position:absolute;left:-10%;width:120%;top:50%;height:0}
#intro svg{position:absolute;left:0;top:0;width:100%;height:auto;aspect-ratio:1106/434;margin-top:-19.6%;overflow:visible}
#say{position:fixed;left:20px;right:20px;bottom:calc(36px + env(safe-area-inset-bottom,0px));margin:auto;max-width:420px;padding:16px 18px;border-radius:14px;background:#fff;color:#23211C;font:16px/1.5 'Inter Tight',Inter,'Helvetica Neue',Helvetica,Arial,sans-serif;text-align:center;box-shadow:0 8px 30px rgba(35,33,28,.25)}
#say[hidden]{display:none}#say button{display:block;width:100%;min-height:48px;margin-top:12px;border:0;border-radius:12px;background:#5F452B;color:#fff;font:inherit;font-weight:600}#say a{color:#5F452B}
</style></head><body><div id="intro" aria-hidden="true"></div><div id="say" role="status" hidden></div><script>${film}</script><script>
(function () {
  var box = document.getElementById('intro'), say = document.getElementById('say'), t0 = Date.now(), shown = '';
  try { if (matchMedia('(prefers-reduced-motion: reduce)').matches) text('soon', 'One moment, the shop is opening.'); else CDIntro(box, function () {}, true); } catch (e) {}
  function text(k, h) { if (shown === k) return; shown = k; say.innerHTML = h; say.hidden = false; var b = say.querySelector('button'); if (b) b.onclick = open; }
  function open() { try { sessionStorage.setItem('intro', '1'); } catch (e) {} if (location.pathname === '/waiting') location.replace('/'); else location.reload(); }
  (function look() {
    var s = (Date.now() - t0) / 1000;
    if (navigator.onLine === false) text('off', 'Your phone is not connected to the internet.<button type="button">Try again</button>');
    else if (s > 60) text('long', 'This is taking longer than usual. Please try again soon, or write to <a href="mailto:orders@ceylondusk.lk">orders@ceylondusk.lk</a>.<button type="button">Try again</button>');
    else if (s > 12) text('soon', 'One moment, the shop is opening.');
    var c = new AbortController(), t = setTimeout(function () { c.abort(); }, 5000);
    fetch('/healthz', { cache: 'no-store', signal: c.signal }).then(function (r) { clearTimeout(t); if (r.ok) open(); else setTimeout(look, 2000); }, function () { clearTimeout(t); setTimeout(look, 2000); });
  })();
})();
</script></body></html>`);
}
function worker() { // its name changes when the page changes, so phones pick up a new version by themselves
  const v = 'cd-waiting-' + crypto.createHash('sha256').update(page()).digest('hex').slice(0, 10);
  return `'use strict';
const KEEP = '${v}';
self.addEventListener('install', (e) => e.waitUntil(caches.open(KEEP).then((c) => c.add(new Request('/waiting', { cache: 'reload' }))).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('cd-waiting-') && k !== KEEP) await caches.delete(k);
  if (self.registration.navigationPreload) await self.registration.navigationPreload.enable();
  await self.clients.claim();
})()));
const wait = async () => { const r = await caches.match('/waiting'); return r ? new Response(await r.text(), { status: 503, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } }) : Response.error(); };
self.addEventListener('fetch', (e) => { // only opening a page; everything else goes to the shop untouched
  if (e.request.mode !== 'navigate' || e.request.method !== 'GET') return;
  e.respondWith((async () => {
    try { const r = (await e.preloadResponse) || (await fetch(e.request)); return r.status >= 502 && r.status <= 504 ? wait() : r; } catch { return wait(); }
  })());
});
`;
}
module.exports = { page, worker };
