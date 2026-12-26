'use strict';
// Shared storefront helpers. All business actions go through the backend API; the response carries the event id
// that is passed to PA.event() so browser pixels and server-side CAPI share one id (de-duplication).
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n, cur = 'LKR') => `${cur} ${Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;

async function api(path, { method = 'GET', body } = {}) {
  const r = await fetch('/api/store' + path, { method, credentials: 'include', headers: { 'content-type': 'application/json', 'x-pa-path': location.pathname }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Something went wrong');
  return j;
}
function toast(msg) { let t = $('.toast'); if (!t) { t = document.createElement('div'); t.className = 'toast'; document.body.appendChild(t); } t.textContent = msg; t.classList.add('show'); setTimeout(() => t.classList.remove('show'), 2200); }
const fire = (ev) => { if (ev && window.PA) PA.onReady(() => PA.event(ev)); };

const ICON = {
  search: '<svg viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21"/></svg>',
  user: '<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7"/></svg>',
  heart: '<svg viewBox="0 0 24 24"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg>',
  bag: '<svg viewBox="0 0 24 24"><path d="M5 8h14l-1 12H6L5 8z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/></svg>',
  menu: '<svg viewBox="0 0 24 24"><path d="M3 7h18M3 12h18M3 17h18"/></svg>',
};
function layout(active) {
  const here = location.pathname + location.search;
  const on = (h) => (here === h ? ' class="on"' : '');
  document.body.insertAdjacentHTML('afterbegin', `<header class="top"><div class="in">
    <button class="burger" id="burger" aria-label="Menu" aria-expanded="false">${ICON.menu}</button>
    <a class="logo" href="/" data-pa-id="logo" aria-label="Ceylon Dusk home"><img src="/brand/logo-dusk.svg" alt="Ceylon Dusk" width="178" height="38"></a>
    <nav id="mainnav"><a href="/"${on('/')} data-pa-id="nav-shop">Shop</a><a href="/blog"${location.pathname.startsWith('/blog') ? ' class="on"' : ''} data-pa-id="nav-blog">Blog</a></nav>
    <div class="icons"><button id="searchbtn" aria-label="Search" aria-expanded="false" data-pa-id="nav-search">${ICON.search}</button>
      <a href="/account" aria-label="Account" data-pa-id="nav-account">${ICON.user}</a><a class="hide-m" href="/wishlist" aria-label="Wishlist" data-pa-id="nav-wishlist">${ICON.heart}</a>
      <a href="/cart" aria-label="Bag" data-pa-id="nav-bag">${ICON.bag}<span class="bagcount" id="bagcount" data-n="0">0</span></a></div>
    <form class="search" action="/" method="get" role="search"><input name="q" placeholder="Search perfumes, notes" aria-label="Search" required autocomplete="off"><input type="hidden" name="s" value="1"><button class="btn" type="submit">Search</button></form></div></header>`);
  const li = (href, text, id) => `<li><a href="${href}" data-pa-id="foot-${id}">${text}</a></li>`;
  const col = (title, links) => `<nav aria-label="${title}"><h2>${title}</h2><ul>${links}</ul></nav>`;
  document.body.insertAdjacentHTML('beforeend', `<footer class="site"><div class="brand"><a href="/" aria-label="Ceylon Dusk home"><img src="/brand/logo-dusk-silver.svg" alt="Ceylon Dusk" width="206" height="44" loading="lazy"></a><p>Where Arabian scents meet Sri Lankan cinnamon</p></div>
    <div class="cols">${col('Ceylon Dusk', li('/about-us', 'About us', 'about') + li('/contact-us', 'Contact us', 'contact') + li('/privacy-policy', 'Privacy policy', 'policy') + li('/blog', 'Blog', 'blog'))}
    ${col('Support', li('/delivery-info', 'Delivery info', 'delivery') + li('/return-policy', 'Return policy', 'returns') + li('/faq', 'FAQ', 'faq') + '<li><button type="button" id="fpriv" data-pa-id="privacy-settings">Privacy settings</button></li>')}
    ${col('Account', li('/account', 'My account', 'account') + li('/wishlist', 'Wishlist', 'wishlist') + li('/cart', 'My bag', 'bag'))}
    ${col('Shop', li('/', 'All perfumes', 'shop'))}</div>
    <div class="legal"><span>© ${new Date().getFullYear()} Ceylon Dusk. All rights reserved.</span><button type="button" id="ftop" aria-label="Back to top" data-pa-id="back-to-top"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"/></svg></button></div></footer>`);
  $('#ftop').onclick = () => scrollTo({ top: 0, behavior: REDUCED ? 'auto' : 'smooth' });
  $('#fpriv').onclick = () => window.PA && PA.openPreferences();
  const sf = $('header.top form.search'), sb = $('#searchbtn');
  sb.onclick = () => { const o = sf.classList.toggle('open'); sb.setAttribute('aria-expanded', o); if (o) sf.q.focus(); };
  $('#burger').onclick = () => { const o = $('#mainnav').classList.toggle('open'); $('#burger').setAttribute('aria-expanded', o); };
  bindBlog();
  // phones keep a small waiting page, shown instead of a server error while the shop restarts
  if ('serviceWorker' in navigator && matchMedia('(max-width: 820px)').matches) addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
  api('/cart').then((c) => setBag(c.count)).catch(() => {});
}
const setBag = (n) => { const e = $('#bagcount'); if (e) { e.textContent = n; e.dataset.n = n; } };

const stars = (n) => `<span class="stars" role="img" aria-label="${n} out of 5 stars">${[1, 2, 3, 4, 5].map((i) => `<i class="${i <= Math.round(n) ? 'on' : ''}">★</i>`).join('')}</span>`;
const reviewCard = (r) => `<article class="rev">${stars(r.rating)}${r.text ? `<p>${esc(r.text)}</p>` : ''}${r.photos?.length ? `<div class="rpics">${r.photos.map((u, i) => `<button type="button" data-pic="${esc(u)}" aria-label="Open picture ${i + 1} from ${esc(r.name)}"><img src="${esc(u)}" alt="" loading="lazy" width="84" height="84"></button>`).join('')}</div>` : ''}<div class="who">${esc(r.name)} · bought ${r.product ? `<a href="/product/${encodeURIComponent(r.product_id)}">${esc(r.product)}</a>` : 'this perfume'} · ${new Date(r.date).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</div></article>`;
document.addEventListener('click', (e) => { // a customer's picture opens large; a tap anywhere closes it
  const b = e.target.closest('[data-pic]'); if (!b) return;
  const d = document.createElement('dialog'); d.className = 'rbig'; d.innerHTML = `<img src="${esc(b.dataset.pic)}" alt="Picture from a buyer"><button type="button" aria-label="Close">×</button>`;
  d.onclick = () => d.close(); d.onclose = () => d.remove(); document.body.append(d); d.showModal();
});
let wished = new Set();
async function loadWishlist() { try { wished = new Set((await api('/wishlist')).ids); } catch { } }
// ---- picture slideshow: cards and product page rotate through a product's pictures every 3 seconds
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const picsOf = (p) => (p.images && p.images.length ? p.images : [p.image]);
const imgTags = (p) => picsOf(p).map((u, i) => `<img class="${i ? '' : 'on'}" ${i ? 'data-src' : 'src'}="${esc(u)}" alt="${esc(p.name)}${i ? ' – picture ' + (i + 1) : ''}">`).join('');
// the first picture comes with the page; each further one is fetched only when its turn comes
const fetchPic = (im) => { if (im && im.dataset.src) { im.src = im.dataset.src; delete im.dataset.src; } return im; };
function slideTo(el, n) {
  const im = $$('img', el); if (im.length < 2) return; const dots = $$('.dots i', el);
  const cur = im.findIndex((x) => x.classList.contains('on')); const to = ((n % im.length) + im.length) % im.length;
  fetchPic(im[to]); im[cur]?.classList.remove('on'); im[to].classList.add('on'); dots.forEach((d, i) => d.classList.toggle('on', i === to));
}
const slideStep = (el, d) => slideTo(el, $$('img', el).findIndex((x) => x.classList.contains('on')) + d);
setInterval(() => {
  if (REDUCED || document.hidden) return;
  $$('[data-slides]').forEach((el) => { if (el._paused || el.matches(':hover') || el.contains(document.activeElement)) return;
    const q = el.getBoundingClientRect(); if (q.bottom < 0 || q.top > innerHeight) return; // off the screen: nothing moves, nothing loads
    const im = $$('img', el), nx = im[(im.findIndex((x) => x.classList.contains('on')) + 1) % im.length]; if (!nx) return;
    if (nx.dataset.src) { nx.addEventListener('load', () => { if (!el._paused) slideTo(el, im.indexOf(nx)); }, { once: true }); fetchPic(nx); } else if (nx.complete) slideStep(el, 1);
  });
}, 3000);
// a soft fade on the side where more notes are waiting
function bindNotes() { $$('.nscroll').forEach((e) => { const f = () => { const r = e.scrollWidth - e.clientWidth; e.parentNode.classList.toggle('more', e.scrollLeft < r - 4); e.parentNode.classList.toggle('back', e.scrollLeft > 4); }; let from = null; // a mouse can grab the row and pull it, as a finger does
  e.addEventListener('pointerdown', (v) => { if (v.pointerType === 'mouse' && v.button === 0) { from = [v.clientX, e.scrollLeft]; } });
  addEventListener('pointermove', (v) => { if (from) { e.classList.add('drag'); e.scrollLeft = from[1] - (v.clientX - from[0]); } });
  addEventListener('pointerup', () => { from = null; e.classList.remove('drag'); });
  e.addEventListener('dragstart', (v) => v.preventDefault());
  e.addEventListener('scroll', f, { passive: true }); addEventListener('resize', f); f(); }); }
// blog strip: one article, the next slides in from the right every 3 seconds. Runs only while it is on the screen.
function bindBlog() {
  const box = $('.bslide'); if (!box) return;
  const all = $$('.post', box), nav = box.nextElementSibling, dots = nav ? $$('.bdot', nav) : []; if (all.length < 2) return;
  const still = REDUCED; let at = 0, seen = false, over = false, since = 0;
  const pic = (i) => { const im = $('img', all[i]); if (im && im.dataset.src) { im.loading = 'eager'; im.src = im.dataset.src; delete im.dataset.src; } return im; };
  const wrap = (i) => (i + all.length) % all.length;
  function go(to, back) {
    to = wrap(to); if (to === at) return;
    const a = all[at], b = all[to]; pic(to); all.forEach((x) => x.classList.remove('out', 'from'));
    b.classList.toggle('left', !!back); a.classList.toggle('left', !back); void b.offsetWidth;
    a.classList.add('out'); a.classList.remove('on'); b.classList.add('on');
    dots.forEach((d, i) => { d.classList.toggle('on', i === to); }); at = to; since = Date.now(); if (!still) pic(wrap(at + 1));
  }
  dots.forEach((d) => { d.onclick = () => go(+d.dataset.i, +d.dataset.i < at); });
  box.onmouseenter = () => { over = true; }; box.onmouseleave = () => { over = false; since = Date.now(); };
  let x0 = null; box.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; since = Date.now(); }, { passive: true });
  box.addEventListener('touchend', (e) => { const dx = e.changedTouches[0].clientX - (x0 ?? 0); if (x0 !== null && Math.abs(dx) > 40) go(at + (dx < 0 ? 1 : -1), dx > 0); x0 = null; }, { passive: true });
  new IntersectionObserver((es) => { seen = es[es.length - 1].isIntersecting; since = Date.now(); if (seen && !still) pic(wrap(at + 1)); }, { threshold: 0.35 }).observe(box);
  setInterval(() => {
    if (!seen || still || over || x0 !== null || document.hidden || box.contains(document.activeElement) || Date.now() - since < 3000) return;
    const im = pic(wrap(at + 1)); if (!im || im.complete) go(at + 1); // a slow connection waits for the picture instead of showing an empty box
  }, 250);
}
function bindGallery(root = document) {
  root.addEventListener('click', (e) => {
    const g = e.target.closest('.gal'); if (!g) return;
    if (e.target.closest('.prev')) slideStep(g, -1); else if (e.target.closest('.next')) slideStep(g, 1);
    else if (e.target.closest('.dots i')) slideTo(g, +e.target.dataset.i);
    else if (e.target.closest('.gpause')) { g._paused = !g._paused; e.target.textContent = g._paused ? '▶' : 'Ⅱ'; e.target.setAttribute('aria-label', g._paused ? 'Play slideshow' : 'Pause slideshow'); }
  });
  let x0 = null; root.addEventListener('touchstart', (e) => { if (e.target.closest('.gal')) x0 = e.touches[0].clientX; }, { passive: true });
  root.addEventListener('touchend', (e) => { const g = e.target.closest('.gal'); if (g && x0 !== null) { const dx = e.changedTouches[0].clientX - x0; if (Math.abs(dx) > 40) slideStep(g, dx < 0 ? 1 : -1); } x0 = null; }, { passive: true });
}
function card(p) {
  const w = wished.has(p.id), id = esc(p.id);
  return `<article class="card" data-pid="${id}">
    <div class="ph-wrap"><a class="stretch" href="/product/${id}" data-pa-id="card-${id}"><div class="ph ${picsOf(p).length > 1 ? 'multi' : ''}" ${picsOf(p).length > 1 ? 'data-slides' : ''}>${imgTags(p)}</div></a>
      ${p.preorder ? `<span class="soldout days"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M2 6h12v10H2zM14 10h4l4 3v3h-8zM6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM18 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z"/></svg><span class="vh">Delivery </span>${p.delivery.replace(' to ', '–')}</span>` : p.low ? `<span class="soldout">Only ${p.stock} left</span>` : p.in_stock ? '' : '<span class="soldout">Sold out</span>'}
      <button class="heart ${w ? 'on' : ''}" data-act="wish" data-pa-id="wish-${id}" aria-label="Wishlist" aria-pressed="${w}">${w ? '♥' : '♡'}</button>
      ${p.in_stock ? `<button class="quick" data-act="add" data-pa-id="add-${id}">Add to bag</button>` : `<a class="quick" href="/product/${id}">Notify me</a>`}</div>
    <div class="cap"><a href="/product/${id}">${esc(p.name)}</a><span class="price">${money(p.price, p.currency)}</span></div>
    <div class="sub">${esc(p.family)} · ${esc(p.size_ml)} ml</div></article>`;
}
async function addToCart(id, qty = 1) {
  try { const r = await api('/cart/items', { method: 'POST', body: { product_id: id, qty } }); setBag(r.cart.count); fire(r.event); toast('Added to your bag'); return r; }
  catch (e) { toast(e.message); }
}
// cards that came ready-made from the server: show which ones are already saved
function markWished() { $$('.card').forEach((c) => { if (wished.has(c.dataset.pid)) { const h = $('.heart', c); h.classList.add('on'); h.textContent = '♥'; h.setAttribute('aria-pressed', 'true'); } }); }
const settled = () => document.documentElement.classList.remove('settling'); // everything above the blog is in place: show it
async function toggleWish(id, btn) {
  const on = !wished.has(id);
  try {
    if (on) { const r = await api('/wishlist/' + id, { method: 'POST' }); fire(r.event); wished.add(id); toast('Saved to wishlist'); }
    else { await api('/wishlist/' + id, { method: 'DELETE' }); wished.delete(id); toast('Removed from wishlist'); }
    if (btn) { btn.classList.toggle('on', on); btn.textContent = on ? '♥' : '♡'; btn.setAttribute('aria-pressed', on); }
  } catch (e) { toast(e.message); }
}
function bindCards(root = document) {
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]'); if (!b) return; const id = b.closest('[data-pid]')?.dataset.pid;
    if (b.dataset.act === 'add' && id) addToCart(id); if (b.dataset.act === 'wish' && id) toggleWish(id, b);
    const link = e.target.closest('a[href^="/product/"]'); if (link && window.PA) PA.track('select_item', { product_id: link.getAttribute('href').split('/').pop() });
  });
}

// Send the buyer to the payment provider's own page with the signed order details.
function payNow(pay) {
  const f = document.createElement('form'); f.method = 'POST'; f.action = pay.action; f.style.display = 'none';
  for (const [k, v] of Object.entries(pay.fields)) { const i = document.createElement('input'); i.type = 'hidden'; i.name = k; i.value = v; f.append(i); }
  document.body.append(f); f.submit();
}
