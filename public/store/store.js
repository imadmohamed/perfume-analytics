'use strict';
// Shared storefront helpers. All business actions go through the backend API; the response carries the event id
// that is passed to PA.event() so browser pixels and server-side CAPI share one id (de-duplication).
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n, cur = 'AED') => `${cur} ${Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;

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
    <a class="logo" href="/" data-pa-id="logo">Maison Oud</a>
    <nav id="mainnav"><a href="/"${on('/')} data-pa-id="nav-shop">Shop</a><a href="/?family=Oud"${on('/?family=Oud')} data-pa-id="nav-oud">Oud</a><a href="/?category=Gift%20Sets" data-pa-id="nav-gifts">Gifts</a></nav>
    <div class="icons"><button id="searchbtn" aria-label="Search" aria-expanded="false" data-pa-id="nav-search">${ICON.search}</button>
      <a href="/account" aria-label="Account" data-pa-id="nav-account">${ICON.user}</a><a class="hide-m" href="/wishlist" aria-label="Wishlist" data-pa-id="nav-wishlist">${ICON.heart}</a>
      <a href="/cart" aria-label="Bag" data-pa-id="nav-bag">${ICON.bag}<span class="bagcount" id="bagcount" data-n="0">0</span></a></div>
    <form class="search" action="/" method="get" role="search"><input name="q" placeholder="Search perfumes, notes" aria-label="Search" required autocomplete="off"><input type="hidden" name="s" value="1"><button class="btn" type="submit">Search</button></form></div></header>`);
  document.body.insertAdjacentHTML('beforeend', `<footer><span>© Maison Oud · Demo storefront</span><span><a onclick="PA.openPreferences()" role="button" tabindex="0" data-pa-id="privacy-settings">Privacy settings</a> &nbsp;·&nbsp; <a href="/account#privacy">Your data</a></span></footer>`);
  const sf = $('header.top form.search'), sb = $('#searchbtn');
  sb.onclick = () => { const o = sf.classList.toggle('open'); sb.setAttribute('aria-expanded', o); if (o) sf.q.focus(); };
  $('#burger').onclick = () => { const o = $('#mainnav').classList.toggle('open'); $('#burger').setAttribute('aria-expanded', o); };
  api('/cart').then((c) => setBag(c.count)).catch(() => {});
}
const setBag = (n) => { const e = $('#bagcount'); if (e) { e.textContent = n; e.dataset.n = n; } };

let wished = new Set();
async function loadWishlist() { try { wished = new Set((await api('/wishlist')).ids); } catch { } }
function card(p) {
  const w = wished.has(p.id), id = esc(p.id);
  return `<article class="card" data-pid="${id}">
    <div class="ph-wrap"><a class="stretch" href="/product/${id}" data-pa-id="card-${id}"><div class="ph"><img loading="lazy" src="${esc(p.image)}" alt="${esc(p.name)}"></div></a>
      ${p.in_stock ? '' : '<span class="soldout">Sold out</span>'}
      <button class="heart ${w ? 'on' : ''}" data-act="wish" data-pa-id="wish-${id}" aria-label="Wishlist" aria-pressed="${w}">${w ? '♥' : '♡'}</button>
      ${p.in_stock ? `<button class="quick" data-act="add" data-pa-id="add-${id}">Add to bag</button>` : `<a class="quick" href="/product/${id}">Notify me</a>`}</div>
    <div class="cap"><a href="/product/${id}">${esc(p.name)}</a><span class="price">${money(p.price, p.currency)}</span></div>
    <div class="sub">${esc(p.family)} · ${esc(p.size_ml)} ml</div></article>`;
}
async function addToCart(id, qty = 1) {
  try { const r = await api('/cart/items', { method: 'POST', body: { product_id: id, qty } }); setBag(r.cart.count); fire(r.event); toast('Added to your bag'); return r; }
  catch (e) { toast(e.message); }
}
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
