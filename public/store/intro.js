'use strict';
// Phone-only opening video: once per visit, on top of the page while the shop loads underneath.
// It never blocks the shop: tap to skip, and it leaves by itself if the phone cannot play it at once.
(function () {
  var seen; try { seen = sessionStorage.getItem('intro'); sessionStorage.setItem('intro', '1'); } catch (e) { return; }
  var is = function (q) { return matchMedia(q).matches; };
  if (seen || !is('(max-width: 600px) and (orientation: portrait)') || is('(prefers-reduced-motion: reduce)') || (navigator.connection && navigator.connection.saveData)) return;
  var root = document.documentElement, box = document.createElement('div'), v = document.createElement('video'), left = false;
  var css = document.createElement('style');
  css.textContent = '#intro{position:fixed;inset:0;z-index:2147483647;background:#0e272c;display:flex;align-items:center;justify-content:center;overflow:hidden;transition:opacity .35s}#intro.off{opacity:0;pointer-events:none}'
    + '#intro video{display:block;width:100%;height:auto;-webkit-mask-image:linear-gradient(transparent,#000 14%,#000 86%,transparent);mask-image:linear-gradient(transparent,#000 14%,#000 86%,transparent)}html.intro{overflow:hidden}';
  document.head.appendChild(css);
  function leave() { if (left) return; left = true; clearTimeout(slow); clearTimeout(max); root.classList.remove('intro'); box.className = 'off'; setTimeout(function () { box.remove(); css.remove(); }, 400); }
  box.id = 'intro'; box.setAttribute('aria-hidden', 'true'); box.onclick = leave;
  v.muted = true; v.defaultMuted = true; v.autoplay = true; v.playsInline = true; v.preload = 'auto';
  v.setAttribute('muted', ''); v.setAttribute('playsinline', ''); v.setAttribute('disableremoteplayback', '');
  var slow = setTimeout(leave, 1800), max = setTimeout(leave, 5000); // slow network, or stuck
  v.onplaying = function () { clearTimeout(slow); }; v.onended = leave; v.onerror = leave;
  v.src = '/brand/intro.mp4'; box.appendChild(v);
  root.classList.add('intro'); root.appendChild(box); // <body> does not exist yet, so the first thing painted is the intro
  var p = v.play(); if (p && p.catch) p.catch(leave); // e.g. iPhone low power mode refuses to play
})();
