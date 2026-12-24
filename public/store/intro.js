'use strict';
// Phone-only opening, once per visit, on top of the page while the shop loads underneath (the animation is in intro-play.js).
// It never blocks the shop: tap to skip, and it leaves by itself if the connection is slow or the phone is too old for it.
(function () {
  var seen; try { seen = sessionStorage.getItem('intro'); sessionStorage.setItem('intro', '1'); } catch (e) { return; }
  var is = function (q) { return matchMedia(q).matches; }, root = document.documentElement;
  if (/bot|crawl|spider|lighthouse|preview|facebookexternalhit/i.test(navigator.userAgent)) return; // search engines should see the shop itself
  if (seen || !root.animate || !is('(max-width: 600px) and (orientation: portrait)') || is('(prefers-reduced-motion: reduce)')) return;
  var box = document.createElement('div'), css = document.createElement('style'), js = document.createElement('script'), left = false, slow;
  css.textContent = '#intro{position:fixed;inset:0;z-index:2147483647;overflow:hidden;background:radial-gradient(circle at 50% 46.6%,#1d5463 0,#174453 24%,#13343f 52%,#0f2830 82%) #0f2830}#intro.land{background:none}#intro.off{opacity:0;transition:opacity .25s;pointer-events:none}'
    + '#intro .lt{position:absolute;inset:0;background:#f6fafb;opacity:0;will-change:opacity}#intro .st{position:absolute;left:9.1%;width:81.8%;top:50%;height:0}'
    + '#intro svg{position:absolute;left:0;top:0;width:100%;height:auto;aspect-ratio:1106/434;margin-top:-19.6%;overflow:visible;transform-origin:0 0;will-change:transform}html.intro{overflow:hidden}html.intro header.top .logo img{opacity:0}';
  function leave(landed) {
    if (left) return; left = true; clearTimeout(slow); root.classList.remove('intro');
    if (landed) { box.remove(); css.remove(); return; }
    box.className = 'off'; setTimeout(function () { box.remove(); css.remove(); }, 280);
  }
  box.id = 'intro'; box.setAttribute('aria-hidden', 'true'); box.onclick = function () { leave(); };
  js.src = '/intro-play.js'; js.onerror = function () { leave(); };
  js.onload = function () { clearTimeout(slow); if (left) return; try { window.CDIntro(box, leave); } catch (e) { leave(); } };
  slow = setTimeout(leave, 1800);
  document.head.appendChild(css); document.head.appendChild(js);
  root.classList.add('intro'); root.appendChild(box); // <body> does not exist yet, so the first thing painted is the intro
})();
