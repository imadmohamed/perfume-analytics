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
    <a class="logo" href="/" data-pa-id="logo" aria-label="Ceylon Dusk home"><img src="/brand/logo.svg" alt="Ceylon Dusk" width="297" height="34"></a>
    <nav id="mainnav"><a href="/"${on('/')} data-pa-id="nav-shop">Shop</a><a href="/?family=Oud"${on('/?family=Oud')} data-pa-id="nav-oud">Oud</a><a href="/?category=Gift%20Sets" data-pa-id="nav-gifts">Gifts</a><a href="/preorder"${on('/preorder')} data-pa-id="nav-preorder">Pre-order</a><a href="/blog"${location.pathname.startsWith('/blog') ? ' class="on"' : ''} data-pa-id="nav-blog">Blog</a></nav>
    <div class="icons"><button id="searchbtn" aria-label="Search" aria-expanded="false" data-pa-id="nav-search">${ICON.search}</button>
      <a href="/account" aria-label="Account" data-pa-id="nav-account">${ICON.user}</a><a class="hide-m" href="/wishlist" aria-label="Wishlist" data-pa-id="nav-wishlist">${ICON.heart}</a>
      <a href="/cart" aria-label="Bag" data-pa-id="nav-bag">${ICON.bag}<span class="bagcount" id="bagcount" data-n="0">0</span></a></div>
    <form class="search" action="/" method="get" role="search"><input name="q" placeholder="Search perfumes, notes" aria-label="Search" required autocomplete="off"><input type="hidden" name="s" value="1"><button class="btn" type="submit">Search</button></form></div></header>`);
  const li = (href, text, id) => `<li><a href="${href}" data-pa-id="foot-${id}">${text}</a></li>`;
  document.body.insertAdjacentHTML('beforeend', `<footer class="site"><ul class="facts"><li><b>Cash on delivery</b><span>Pay when it arrives. Pre-orders are card only</span></li><li><b>Free delivery over LKR 40,000</b><span>LKR 500 for smaller orders</span></li><li><b>Order updates by email</b><span>From packed to delivered</span></li></ul>
    <div class="cols"><div class="brand"><a href="/" aria-label="Ceylon Dusk home"><img src="/brand/logo-white.svg" alt="Ceylon Dusk" width="245" height="28" loading="lazy"></a><p>Where Arabian scents meet Sri Lankan cinnamon</p></div>
    <nav aria-label="Shop links"><h2>Shop</h2><ul>${li('/', 'All perfumes', 'shop')}${li('/preorder', 'Pre-order', 'preorder')}${li('/wishlist', 'Wishlist', 'wishlist')}</ul></nav>
    <nav aria-label="Help links"><h2>Help</h2><ul>${li('/account', 'Your account', 'account')}${li('/account#privacy', 'Your data', 'data')}<li><button type="button" id="fpriv" data-pa-id="privacy-settings">Privacy settings</button></li></ul></nav>
    <nav aria-label="Perfume guides"><h2>Guides</h2><ul>${li('/blog/check-perfume-original-or-fake', 'Is this perfume original?', 'g1')}${li('/blog/edt-edp-parfum-difference', 'EDT, EDP or Parfum?', 'g2')}${li('/blog', 'All guides', 'blog')}</ul></nav>
    <div class="ask"><h2>Questions?</h2><p>Write to us before or after you buy.</p><a class="mail" href="mailto:orders@ceylondusk.lk" data-pa-id="foot-email">orders@ceylondusk.lk</a></div></div>
    <div class="legal"><span>© ${new Date().getFullYear()} Ceylon Dusk</span><span>Sri Lanka · Prices in LKR</span></div></footer>`);
  $('#fpriv').onclick = () => window.PA && PA.openPreferences();
  const sf = $('header.top form.search'), sb = $('#searchbtn');
  sb.onclick = () => { const o = sf.classList.toggle('open'); sb.setAttribute('aria-expanded', o); if (o) sf.q.focus(); };
  $('#burger').onclick = () => { const o = $('#mainnav').classList.toggle('open'); $('#burger').setAttribute('aria-expanded', o); };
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
const imgTags = (p) => picsOf(p).map((u, i) => `<img ${i ? 'loading="lazy"' : ''} class="${i ? '' : 'on'}" src="${esc(u)}" alt="${esc(p.name)}${i ? ' – picture ' + (i + 1) : ''}">`).join('');
function slideTo(el, n) {
  const im = $$('img', el); if (im.length < 2) return; const dots = $$('.dots i', el);
  const cur = im.findIndex((x) => x.classList.contains('on')); const to = ((n % im.length) + im.length) % im.length;
  im[cur]?.classList.remove('on'); im[to].classList.add('on'); dots.forEach((d, i) => d.classList.toggle('on', i === to));
}
const slideStep = (el, d) => slideTo(el, $$('img', el).findIndex((x) => x.classList.contains('on')) + d);
setInterval(() => {
  if (REDUCED || document.hidden) return;
  $$('[data-slides]').forEach((el) => { if (el._paused || el.matches(':hover') || el.contains(document.activeElement)) return; slideStep(el, 1); });
}, 3000);
// a soft fade on the side where more notes are waiting
function bindNotes() { $$('.nscroll').forEach((e) => { const f = () => { const r = e.scrollWidth - e.clientWidth; e.parentNode.classList.toggle('more', e.scrollLeft < r - 4); e.parentNode.classList.toggle('back', e.scrollLeft > 4); }; let from = null; // a mouse can grab the row and pull it, as a finger does
  e.addEventListener('pointerdown', (v) => { if (v.pointerType === 'mouse' && v.button === 0) { from = [v.clientX, e.scrollLeft]; } });
  addEventListener('pointermove', (v) => { if (from) { e.classList.add('drag'); e.scrollLeft = from[1] - (v.clientX - from[0]); } });
  addEventListener('pointerup', () => { from = null; e.classList.remove('drag'); });
  e.addEventListener('dragstart', (v) => v.preventDefault());
  e.addEventListener('scroll', f, { passive: true }); addEventListener('resize', f); f(); }); }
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
      ${p.preorder ? '<span class="soldout">Pre-order</span>' : p.low ? `<span class="soldout">Only ${p.stock} left</span>` : p.in_stock ? '' : '<span class="soldout">Sold out</span>'}
      <button class="heart ${w ? 'on' : ''}" data-act="wish" data-pa-id="wish-${id}" aria-label="Wishlist" aria-pressed="${w}">${w ? '♥' : '♡'}</button>
      ${p.in_stock ? `<button class="quick" data-act="add" data-pa-id="add-${id}">${p.preorder ? 'Pre-order' : 'Add to bag'}</button>` : `<a class="quick" href="/product/${id}">${p.preorder ? 'Opens soon' : 'Notify me'}</a>`}</div>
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
