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

function layout(active) {
  document.body.insertAdjacentHTML('afterbegin', `<header class="top"><div class="in">
    <a class="logo" href="/" data-pa-id="logo">MAISON OUD</a>
    <nav><a href="/" data-pa-id="nav-shop">Shop</a><a href="/?family=Oud" data-pa-id="nav-oud">Oud</a><a href="/?category=Gift%20Sets" data-pa-id="nav-gifts">Gifts</a><a href="/wishlist" data-pa-id="nav-wishlist">Wishlist</a><a href="/account" data-pa-id="nav-account">Account</a></nav>
    <form action="/" method="get" role="search"><input name="q" placeholder="Search perfumes, notes…" aria-label="Search" required><input type="hidden" name="s" value="1"><button aria-label="Search">⌕</button></form>
    <a href="/cart" data-pa-id="nav-bag">Bag<span class="bagcount" id="bagcount">0</span></a></div></header>`);
  document.body.insertAdjacentHTML('beforeend', `<footer>© Maison Oud · Demo storefront · <a onclick="PA.openPreferences()" role="button" tabindex="0" data-pa-id="privacy-settings">Privacy settings</a> · <a href="/account#privacy">Your data</a></footer>`);
  api('/cart').then((c) => setBag(c.count)).catch(() => {});
}
const setBag = (n) => { const e = $('#bagcount'); if (e) e.textContent = n; };

let wished = new Set();
async function loadWishlist() { try { wished = new Set((await api('/wishlist')).ids); } catch { } }
function card(p) {
  const w = wished.has(p.id);
  return `<article class="card" data-pid="${esc(p.id)}">
    <button class="heart ${w ? 'on' : ''}" data-act="wish" data-pa-id="wish-${esc(p.id)}" aria-label="Wishlist" aria-pressed="${w}">${w ? '♥' : '♡'}</button>
    <a class="stretch" href="/product/${esc(p.id)}" data-pa-id="card-${esc(p.id)}"><img loading="lazy" src="${esc(p.image)}" alt="${esc(p.name)}"></a>
    <div class="b"><div class="meta">${esc(p.brand)} · ${esc(p.family)}</div><h3><a href="/product/${esc(p.id)}" style="text-decoration:none">${esc(p.name)}</a></h3>
      <div class="muted sans" style="font-size:13px">${esc(p.size_ml)} ml · ${esc(p.category)}</div><div class="price">${money(p.price, p.currency)}</div>
      <div class="row">${p.in_stock ? `<button class="btn" data-act="add" data-pa-id="add-${esc(p.id)}" style="flex:1">Add to bag</button>` : `<a class="btn alt" href="/product/${esc(p.id)}" style="flex:1">Sold out · notify me</a>`}</div></div></article>`;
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
