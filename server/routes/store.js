'use strict';
// Storefront backend API. Each business action (cart, wishlist, checkout, order, sign-up, enquiry) is recorded as a
// first-party event BY THE SERVER, and the same event_id is returned so the browser pixels can de-duplicate against server-side CAPI.
const express = require('express');
const db = require('../db');
const C = require('../crypto');
const cfg = require('../config');
const S = require('../services/settings');
const U = require('../services/util');
const T = require('../services/tracking');
const crm = require('../services/crm');
const commerce = require('../services/commerce');
const reviews = require('../services/reviews');
const automation = require('../services/automation');
const privacy = require('../services/privacy');
const payhere = require('../services/payhere');

const r = express.Router();
r.use(express.json({ limit: '50kb' }));
const apiLimit = U.rateLimit({ windowMs: 60000, max: 600 });
const orderLimit = U.rateLimit({ windowMs: 3600000, max: +process.env.ORDER_RATE_MAX || 20 }); // each order sends a paid SMS
const authLimit = U.rateLimit({ windowMs: 15 * 60000, max: 15 });
r.use(apiLimit);

const h = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const pathOf = (req) => (req.get('x-pa-path') || '/').split('?')[0].slice(0, 200);
const cur = () => S.get('currency');
const evItem = (p, qty) => ({ id: p.id, item_id: p.id, name: p.name, price: p.price, quantity: qty, category: p.category, brand: p.brand });

// ---------- catalogue ----------
r.get('/products', h((req, res) => {
  const { q, category, family, gender, brand, note, sort, log } = req.query;
  let rows = db.all('SELECT * FROM products WHERE active=1').map(commerce.product);
  if (req.query.preorder === '1') rows = rows.filter((p) => p.preorder); // the shop page shows everything; pre-order perfumes carry a badge
  if (category) rows = rows.filter((p) => p.category === category);
  if (family) rows = rows.filter((p) => p.family === family);
  if (gender) rows = rows.filter((p) => p.gender === gender);
  if (brand) rows = rows.filter((p) => p.brand === brand);
  if (note) rows = rows.filter((p) => [...p.notes.top, ...p.notes.heart, ...p.notes.base].some((n) => n.toLowerCase() === String(note).toLowerCase()));
  if (q) {
    const toks = String(q).toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6);
    rows = rows.filter((p) => { const hay = [p.name, p.brand, p.family, p.category, p.gender, p.description, ...p.notes.top, ...p.notes.heart, ...p.notes.base].join(' ').toLowerCase(); return toks.every((t) => hay.includes(t)); });
  }
  if (sort === 'price_asc') rows.sort((a, b) => a.price - b.price); else if (sort === 'price_desc') rows.sort((a, b) => b.price - a.price); else rows.sort((a, b) => a.name.localeCompare(b.name));
  const out = { products: rows, currency: cur() };
  if (q && log === '1') {
    const query = String(q).trim().toLowerCase().slice(0, 80);
    const ev = T.serverEvent(req, res, 'search', { props: { query, results: rows.length }, path: pathOf(req) });
    if (ev.recorded) db.run('INSERT INTO search_queries(ts,visitor_id,session_id,customer_id,query,results) VALUES(?,?,?,?,?,?)', Date.now(), ev.visitor.id, ev.session.id, ev.visitor.customer_id, query, rows.length);
    out.event = { id: ev.event_id, name: 'search', query };
  }
  res.json(out);
}));
r.get('/facets', h((req, res) => {
  const ps = db.all('SELECT * FROM products WHERE active=1');
  const uniq = (f) => [...new Set(ps.map(f))].sort();
  res.json({ categories: uniq((p) => p.category), families: uniq((p) => p.family), brands: uniq((p) => p.brand), genders: uniq((p) => p.gender), currency: cur() });
}));
r.get('/products/:id', h((req, res) => {
  const p = db.get('SELECT * FROM products WHERE id=? AND active=1', req.params.id);
  if (!p) return res.status(404).json({ error: 'Product not found' });
  const prod = commerce.product(p);
  res.json({ product: prod, reviews: reviews.forProduct(p.id), event: { name: 'view_item', items: [evItem(prod, 1)], value: prod.price, currency: prod.currency } });
}));
// feedback after delivery (signed link from the email; see services/reviews.js)
const feedbackLimit = U.rateLimit({ windowMs: 15 * 60000, max: 60 });
r.get('/feedback', feedbackLimit, h((req, res) => res.set('Cache-Control', 'no-store').json(reviews.form(req.query.t))));
r.post('/feedback', feedbackLimit, h((req, res) => { reviews.submit(req.body || {}); res.json({ ok: true }); }));
r.post('/feedback/photo', feedbackLimit, express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: '10mb' }), h(async (req, res) => res.json({ ok: true, name: await reviews.addPhoto(req.query.t, req.query.product, req.body) })));
r.get('/reviews/latest', h((req, res) => res.json({ reviews: reviews.latest(3) })));
r.get('/recommendations', h((req, res) => {
  const exclude = String(req.query.exclude || '').split(',').filter(Boolean);
  const v = T.getVisitor(req), cust = crm.currentCustomer(req);
  const owners = [];
  if (v && v.consent_personalisation) owners.push(['v', v.id]);
  if (cust && cust.consent_profiling) owners.push(['c', cust.id]);
  res.json({ ...commerce.recommend(owners, Math.min(+req.query.n || 4, 8), exclude) });
}));

// ---------- cart ----------
function cartCtx(req, res) {
  const id = commerce.ensureBasket(req, res);
  const v = T.getVisitor(req), cust = crm.currentCustomer(req);
  return { id, visitorId: v?.id || null, customerId: cust?.id || null };
}
r.get('/cart', h((req, res) => { const c = cartCtx(req, res); res.json(commerce.cartView(c.id)); }));
r.post('/cart/items', h((req, res) => {
  const c = cartCtx(req, res), qty = Math.max(1, Math.min(10, parseInt(req.body.qty) || 1));
  const p = db.get('SELECT * FROM products WHERE id=? AND active=1', req.body.product_id);
  if (!p) return res.status(404).json({ error: 'Product not found' });
  const existing = db.get('SELECT qty FROM cart_items WHERE cart_id=? AND product_id=?', c.id, p.id)?.qty || 0;
  if (p.preorder && !payhere.enabled()) return res.status(409).json({ error: 'Pre-orders open soon, when card payment is ready' });
  const inBag = commerce.cartView(c.id).items.filter((i) => i.product_id !== p.id);
  if (inBag.some((i) => !!i.preorder !== !!p.preorder)) return res.status(409).json({ error: p.preorder ? 'Pre-order perfumes need their own order. Please finish or empty your bag first.' : 'Your bag has a pre-order perfume. Please finish that order first.' });
  if (p.preorder && existing + qty > 10) return res.status(409).json({ error: 'You can pre-order up to 10 at a time' });
  if (!p.preorder && existing + qty > p.stock) return res.status(409).json({ error: p.stock ? `Only ${p.stock} left in stock` : 'Sold out' });
  commerce.touchCart(c.id, c);
  db.run('INSERT INTO cart_items(cart_id,product_id,qty,price,added_at) VALUES(?,?,?,?,?) ON CONFLICT(cart_id,product_id) DO UPDATE SET qty=qty+excluded.qty, price=excluded.price', c.id, p.id, qty, p.price, Date.now());
  const ev = T.serverEvent(req, res, 'add_to_cart', { productId: p.id, props: { items: [{ product_id: p.id, name: p.name, qty, price: p.price }], value: p.price * qty, currency: cur() }, path: pathOf(req) });
  res.json({ cart: commerce.cartView(c.id), event: { id: ev.event_id, name: 'add_to_cart', items: [evItem(p, qty)], value: p.price * qty, currency: cur() } });
}));
const setQty = (req, res, rawQty) => {
  const c = cartCtx(req, res), qty = Math.max(0, Math.min(10, parseInt(rawQty) || 0));
  const it = db.get('SELECT i.*, CASE WHEN p.preorder THEN 10 ELSE p.stock END stock, p.name, p.category, p.brand FROM cart_items i JOIN products p ON p.id=i.product_id WHERE i.cart_id=? AND i.product_id=?', c.id, req.params.pid);
  if (!it) return res.status(404).json({ error: 'Item not in cart' });
  if (qty > it.stock) return res.status(409).json({ error: `Only ${it.stock} left in stock` });
  commerce.touchCart(c.id, c);
  if (qty === 0) db.run('DELETE FROM cart_items WHERE cart_id=? AND product_id=?', c.id, it.product_id); else db.run('UPDATE cart_items SET qty=? WHERE cart_id=? AND product_id=?', qty, c.id, it.product_id);
  let event = null;
  if (qty < it.qty) {
    const ev = T.serverEvent(req, res, 'remove_from_cart', { productId: it.product_id, props: { items: [{ product_id: it.product_id, name: it.name, qty: it.qty - qty, price: it.price }], value: it.price * (it.qty - qty), currency: cur() }, path: pathOf(req) });
    event = { id: ev.event_id, name: 'remove_from_cart' };
  }
  res.json({ cart: commerce.cartView(c.id), event });
};
r.patch('/cart/items/:pid', h((req, res) => setQty(req, res, req.body?.qty)));
r.delete('/cart/items/:pid', h((req, res) => setQty(req, res, 0)));
r.get('/cart/recover', h((req, res) => {
  const cart = db.get("SELECT * FROM carts WHERE recovery_token=? AND status IN ('abandoned','open')", String(req.query.token || ''));
  if (!cart) return res.redirect('/cart');
  res.cookie(commerce.BASKET, cart.id, { httpOnly: true, sameSite: 'lax', secure: cfg.SECURE_COOKIES, maxAge: 90 * 86400000, path: '/' });
  const q = new URLSearchParams(); for (const k of ['utm_source', 'utm_medium', 'utm_campaign']) if (req.query[k]) q.set(k, String(req.query[k]).slice(0, 80));
  res.redirect('/cart' + (q.toString() ? '?' + q : ''));
}));

// ---------- wishlist ----------
r.get('/wishlist', h((req, res) => {
  const c = cartCtx(req, res);
  const rows = db.all('SELECT product_id FROM wishlist WHERE holder=? OR (customer_id IS NOT NULL AND customer_id=?) ORDER BY added_at DESC', c.id, c.customerId);
  const ids = [...new Set(rows.map((x) => x.product_id))];
  res.json({ ids, products: ids.map((id) => db.get('SELECT * FROM products WHERE id=?', id)).filter(Boolean).map(commerce.product) });
}));
r.post('/wishlist/:pid', h((req, res) => {
  const c = cartCtx(req, res);
  const p = db.get('SELECT * FROM products WHERE id=? AND active=1', req.params.pid);
  if (!p) return res.status(404).json({ error: 'Product not found' });
  const r1 = db.run('INSERT OR IGNORE INTO wishlist(holder,customer_id,product_id,added_at) VALUES(?,?,?,?)', c.id, c.customerId, p.id, Date.now());
  let event = null;
  if (r1.changes) {
    const ev = T.serverEvent(req, res, 'add_to_wishlist', { productId: p.id, props: { items: [{ product_id: p.id, name: p.name, qty: 1, price: p.price }], value: p.price, currency: cur() }, path: pathOf(req) });
    event = { id: ev.event_id, name: 'add_to_wishlist', items: [evItem(p, 1)], value: p.price, currency: cur() };
  }
  res.json({ ok: true, event });
}));
r.delete('/wishlist/:pid', h((req, res) => {
  const c = cartCtx(req, res);
  db.run('DELETE FROM wishlist WHERE (holder=? OR customer_id=?) AND product_id=?', c.id, c.customerId || -1, req.params.pid);
  T.serverEvent(req, res, 'remove_from_wishlist', { productId: req.params.pid, path: pathOf(req) });
  res.json({ ok: true });
}));

// ---------- account ----------
const sanitizePrefs = (p = {}) => ({
  families: (Array.isArray(p.families) ? p.families : []).slice(0, 8).map((x) => String(x).slice(0, 40)),
  notes: (Array.isArray(p.notes) ? p.notes : []).slice(0, 12).map((x) => String(x).slice(0, 40)),
  gender: ['Women', 'Men', 'Unisex', ''].includes(p.gender) ? p.gender : '',
  budget_max: Math.max(0, Math.min(100000, +p.budget_max || 0)) || null,
  occasions: (Array.isArray(p.occasions) ? p.occasions : []).slice(0, 6).map((x) => String(x).slice(0, 40)),
});
function attachSession(req, res, customer, method) {
  crm.startSession(res, customer.id);
  const v = T.getVisitor(req);
  const link = v ? crm.linkVisitor(v.id, customer.id, method) : { linked: false, reason: 'no_tracking_consent' };
  // anonymous basket + wishlist follow the customer
  const basket = req.cookies?.[commerce.BASKET];
  if (basket) {
    db.run('UPDATE carts SET customer_id=? WHERE id=? AND customer_id IS NULL', customer.id, basket);
    db.run('UPDATE wishlist SET customer_id=? WHERE holder=? AND customer_id IS NULL', customer.id, basket);
  }
  return link;
}
const consentsFrom = (b) => b && typeof b === 'object' ? { email: !!b.email, sms: !!b.sms, whatsapp: !!b.whatsapp, ads: !!b.ads, profiling: !!b.profiling } : undefined;

r.post('/auth/register', authLimit, h((req, res) => {
  const b = req.body || {};
  if (db.get("SELECT 1 x FROM customers WHERE email_hash=? AND password_hash IS NOT NULL", C.blind(C.normEmail(b.email)))) return res.status(409).json({ error: 'An account with this email already exists. Please sign in.' });
  const { customer, created } = crm.create({ name: b.name, email: b.email, phone: b.phone, password: b.password || (() => { throw crm.httpErr(400, 'Password must be at least 8 characters'); })(), prefs: sanitizePrefs(b.prefs), consents: consentsFrom(b.consents), via: 'register' });
  const link = attachSession(req, res, customer, 'register');
  const ev = T.serverEvent(req, res, 'sign_up', { props: { method: 'email', user: userHashes(req, customer) }, path: pathOf(req) });
  if (created) automation.onRegistered(customer.id);
  res.json({ ok: true, linked: link.linked, event: { id: ev.event_id, name: 'sign_up' }, customer: me(customer.id) });
}));
r.post('/auth/login', authLimit, h((req, res) => {
  const row = db.get("SELECT * FROM customers WHERE email_hash=? AND status='active'", C.blind(C.normEmail(req.body?.email)));
  if (!row || !row.password_hash || !C.verifyPassword(String(req.body?.password || ''), row.password_hash)) { C.hashPassword('x'); return res.status(401).json({ error: 'Invalid email or password' }); }
  const link = attachSession(req, res, row, 'login');
  T.serverEvent(req, res, 'login', { path: pathOf(req) });
  res.json({ ok: true, linked: link.linked, customer: me(row.id) });
}));
r.post('/auth/logout', h((req, res) => { crm.endSession(req, res); res.json({ ok: true }); }));
function me(id) {
  const row = db.get('SELECT * FROM customers WHERE id=?', id);
  const d = crm.decrypt(row);
  return { customer_id: d.customer_id, name: d.name, email: d.email, phone: d.phone, prefs: d.prefs, consent: d.consent };
}
r.get('/auth/me', h((req, res) => { const c = crm.currentCustomer(req); res.json({ customer: c ? me(c.id) : null }); }));
r.put('/auth/me', h((req, res) => {
  const c = crm.currentCustomer(req); if (!c) return res.status(401).json({ error: 'Sign in required' });
  const b = req.body || {};
  if (b.name !== undefined) { if (String(b.name).trim().length < 2) return res.status(400).json({ error: 'Name is required' }); db.run('UPDATE customers SET name_enc=? WHERE id=?', C.encrypt(String(b.name).trim().slice(0, 100)), c.id); }
  if (b.phone !== undefined) { const ph = b.phone ? C.normPhone(b.phone) : ''; if (ph && !C.isPhone(ph)) return res.status(400).json({ error: 'Phone looks invalid' }); db.run('UPDATE customers SET phone_enc=?, phone_hash=? WHERE id=?', ph ? C.encrypt(ph) : null, ph ? C.blind(ph) : null, c.id); }
  if (b.prefs !== undefined) db.run('UPDATE customers SET prefs=? WHERE id=?', JSON.stringify(sanitizePrefs(b.prefs)), c.id);
  if (b.consents) crm.setConsents(c.id, consentsFrom(b.consents), 'account');
  res.json({ ok: true, customer: me(c.id) });
}));
r.get('/auth/export', h((req, res) => {
  const c = crm.currentCustomer(req); if (!c) return res.status(401).json({ error: 'Sign in required' });
  db.run('INSERT INTO dsr_requests(ts,customer_id,email_hash,type,status,completed_at,handled_by) VALUES(?,?,?,?,?,?,?)', Date.now(), c.id, c.email_hash, 'export', 'completed', Date.now(), 'self-service');
  res.set('Content-Disposition', 'attachment; filename="my-data.json"').json(privacy.exportCustomer(c.id));
}));
r.delete('/auth/me', authLimit, h((req, res) => {
  const c = crm.currentCustomer(req); if (!c) return res.status(401).json({ error: 'Sign in required' });
  if (c.password_hash && !C.verifyPassword(String(req.body?.password || ''), c.password_hash)) return res.status(403).json({ error: 'Password confirmation failed' });
  privacy.deleteCustomer(c.id, { by: 'self-service' });
  crm.endSession(req, res);
  res.json({ ok: true });
}));
r.get('/auth/orders', h((req, res) => {
  const c = crm.currentCustomer(req); if (!c) return res.status(401).json({ error: 'Sign in required' });
  res.json({ orders: db.all('SELECT id, public_id, created_at, status, total, currency FROM orders WHERE customer_id=? ORDER BY created_at DESC', c.id).map((o) => ({ ...o, items: db.all('SELECT name, qty, price FROM order_items WHERE order_id=?', o.id) })) });
}));

// hashed identifiers for ad platforms: ONLY when this visitor consented to marketing cookies
function userHashes(req, customer) {
  const v = T.getVisitor(req);
  if (!v || !v.consent_marketing || !customer) return undefined;
  const em = C.decrypt(customer.email_enc), ph = customer.phone_enc ? C.decrypt(customer.phone_enc) : null;
  return { em: em ? C.sha256(C.normEmail(em)) : undefined, ph: ph ? C.sha256(C.normPhone(ph).replace('+', '')) : undefined };
}

// ---------- checkout ----------
r.post('/checkout/start', h((req, res) => {
  const c = cartCtx(req, res), view = commerce.cartView(c.id);
  if (!view.items.length) return res.status(400).json({ error: 'Your bag is empty' });
  const v = T.getVisitor(req);
  let k = db.get("SELECT * FROM checkouts WHERE cart_id=? AND status IN ('started','abandoned') ORDER BY started_at DESC LIMIT 1", c.id);
  const now = Date.now();
  let isNew = false;
  if (!k) { isNew = true; const id = C.token(12); db.run('INSERT INTO checkouts(id,cart_id,visitor_id,session_id,customer_id,started_at,updated_at,step,status,value) VALUES(?,?,?,?,?,?,?,?,?,?)', id, c.id, v?.id || null, req.cookies?.[T.SID] || null, c.customerId, now, now, 'contact', 'started', view.total); k = { id }; }
  else db.run("UPDATE checkouts SET updated_at=?, status='started', abandoned_at=NULL, value=?, customer_id=COALESCE(?,customer_id) WHERE id=?", now, view.total, c.customerId, k.id);
  commerce.touchCart(c.id, c);
  let event = null;
  if (isNew) {
    const ev = T.serverEvent(req, res, 'begin_checkout', { props: { items: view.items.map((i) => ({ product_id: i.product_id, name: i.name, qty: i.qty, price: i.price })), value: view.total, currency: view.currency }, path: pathOf(req) });
    event = { id: ev.event_id, name: 'begin_checkout', value: view.total, currency: view.currency, items: view.items.map((i) => ({ id: i.product_id, name: i.name, price: i.price, quantity: i.qty })) };
  }
  res.json({ checkout_id: k.id, cart: view, event, card_enabled: payhere.enabled() });
}));
r.post('/checkout/progress', h((req, res) => {
  const c = cartCtx(req, res);
  db.run("UPDATE checkouts SET updated_at=?, step=? WHERE cart_id=? AND status='started'", Date.now(), String(req.body?.step || 'contact').slice(0, 20), c.id);
  res.json({ ok: true });
}));

r.post('/checkout/complete', orderLimit, h((req, res) => {
  const b = req.body || {}, c = cartCtx(req, res), view = commerce.cartView(c.id);
  if (!view.items.length) return res.status(400).json({ error: 'Your bag is empty' });
  const addr = b.address || {};
  if (!addr.line1 || !addr.city) return res.status(400).json({ error: 'Delivery address is required' });
  if (!commerce.DISTRICTS.includes(addr.city)) return res.status(400).json({ error: 'Please choose your district from the list' });
  if (!['cod', 'card_hosted'].includes(b.payment_method)) return res.status(400).json({ error: 'Choose a payment method' });
  const card = b.payment_method === 'card_hosted';
  if (view.mixed) return res.status(409).json({ error: 'Pre-order perfumes need their own order. Please remove them or the other items from your bag.' });
  if (view.preorder && !card) return res.status(400).json({ error: 'Pre-order perfumes are paid by card only. Cash on delivery is not available for them.' });
  if (view.preorder && !payhere.enabled()) return res.status(400).json({ error: 'Pre-orders open soon, when card payment is ready.' });
  if (card && !payhere.enabled()) return res.status(400).json({ error: 'Card payment is not available yet. Please choose cash on delivery.' });
  const loggedIn = crm.currentCustomer(req);
  const phone = C.normPhone(b.phone || (loggedIn?.phone_enc ? C.decrypt(loggedIn.phone_enc) : ''));
  if (!C.isPhone(phone)) return res.status(400).json({ error: 'Enter a valid mobile number, for example 077 123 4567. We send your order confirmation to it.' });
  const v = T.getVisitor(req);
  const attr = T.attributionFor(req);
  let result;
  try {
    result = db.tx(() => {
      for (const it of view.items) { // re-check stock under the write lock, then decrement (inventory module)
        const p = db.get('SELECT stock, name, preorder FROM products WHERE id=?', it.product_id);
        if (!p || (!p.preorder && p.stock < it.qty)) throw crm.httpErr(409, `${p?.name || 'An item'} is no longer available in that quantity`);
      }
      let customerRow = loggedIn;
      let created = false;
      if (!customerRow) {
        const out = crm.create({ name: b.name, email: b.email, phone: b.phone, consents: consentsFrom(b.consents), via: 'checkout' }, v?.id || null);
        customerRow = out.customer; created = out.created;
      } else {
        if (b.consents) crm.setConsents(customerRow.id, consentsFrom(b.consents), 'checkout');
        if (v) crm.linkVisitor(v.id, customerRow.id, 'checkout');
      }
      const pub = 'ORD-' + Date.now().toString(36).toUpperCase() + C.token(3).replace(/[^A-Za-z0-9]/g, 'X').toUpperCase().slice(0, 3);
      const cart = db.get('SELECT * FROM carts WHERE id=?', c.id);
      const f = attr?.first, l = attr?.last, n = attr?.lastNonDirect;
      const o = db.run(`INSERT INTO orders(public_id,customer_id,visitor_id,session_id,cart_id,created_at,status,subtotal,shipping,total,currency,payment_method,ship_name_enc,ship_addr_enc,ship_phone_enc,event_id,
          ft_source,ft_medium,ft_campaign,ft_channel,lt_source,lt_medium,lt_campaign,lt_channel,lnd_source,lnd_medium,lnd_campaign,lnd_channel,device_type,via_reminder,preorder)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        pub, customerRow.id, v?.id || null, attr?.session?.id || null, c.id, Date.now(), card ? 'awaiting_payment' : 'confirmed', view.subtotal, view.shipping, view.total, view.currency, b.payment_method,
        C.encrypt(String(b.name || C.decrypt(customerRow.name_enc) || '').slice(0, 100)), C.encrypt(JSON.stringify({ line1: String(addr.line1).slice(0, 200), city: String(addr.city).slice(0, 60), country: 'Sri Lanka' })), C.encrypt(phone), 'purchase_' + pub,
        f?.source || null, f?.medium || null, f?.campaign || null, f?.channel || null, l?.source || null, l?.medium || null, l?.campaign || null, l?.channel || null, n?.source || null, n?.medium || null, n?.campaign || null, n?.channel || null,
        attr?.session?.device_type || null, cart?.reminders_sent > 0 ? 1 : 0, view.preorder ? 1 : 0);
      for (const it of view.items) {
        db.run('INSERT INTO order_items(order_id,product_id,name,qty,price,preorder) VALUES(?,?,?,?,?,?)', o.lastInsertRowid, it.product_id, it.name, it.qty, it.price, it.preorder ? 1 : 0);
        if (!it.preorder) db.run('UPDATE products SET stock=stock-? WHERE id=?', it.qty, it.product_id);
      }
      db.run("UPDATE carts SET status='converted', updated_at=?, recovered_after_reminder=? WHERE id=?", Date.now(), cart?.reminders_sent > 0 ? 1 : 0, c.id);
      db.run("UPDATE checkouts SET status='completed', updated_at=? WHERE cart_id=? AND status IN ('started','abandoned')", Date.now(), c.id);
      return { order: db.get('SELECT * FROM orders WHERE id=?', o.lastInsertRowid), customer: customerRow, created };
    });
  } catch (e) { if (e.status) return res.status(e.status).json({ error: e.message }); throw e; }

  const { order, customer, created } = result;
  if (created) automation.onRegistered(customer.id);
  commerce.newBasket(res);
  const tok = C.sign({ oid: order.public_id, exp: Date.now() + 86400000 });
  // card: nothing is confirmed, messaged or counted as a sale until PayHere's signed notice arrives
  if (card) return res.json({ ok: true, order_id: order.public_id, total: order.total, currency: order.currency, token: tok, pay: payhere.form(order, automation.origin(), tok) });
  const ev = recordPurchase(req, res, order, customer);
  confirmToBuyer(order);
  res.json({ ok: true, order_id: order.public_id, total: order.total, currency: order.currency, token: tok, recorded: ev.recorded });
}));

function recordPurchase(req, res, order, customer) { // idempotent: the event id belongs to the order
  const items = db.all('SELECT product_id, name, qty, price FROM order_items WHERE order_id=?', order.id);
  return T.serverEvent(req, res, 'purchase', { eventId: order.event_id, props: { order_id: order.public_id, value: order.total, currency: order.currency, items, user: customer ? userHashes(req, customer) : undefined }, path: pathOf(req) });
}
function confirmToBuyer(order) { // confirmation email + SMS; a delivery problem must never fail the order
  try { const oa = require('../services/orderAlert'); oa.queue(order); oa.send().catch(() => {}); } catch (e) { console.error('[order-alert]', e.message); }
  try {
    const a = JSON.parse(C.decrypt(order.ship_addr_enc) || '{}');
    if (automation.onOrderPlaced(order, order.customer_id, db.all('SELECT product_id, name, qty, price FROM order_items WHERE order_id=?', order.id), { name: C.decrypt(order.ship_name_enc), ...a })) automation.processOutbox(5).catch(() => {});
  } catch (e) { console.error('[order-confirmation]', e.message); }
}

// PayHere's server calls this (form-encoded). Only a correct signature, order, amount and currency can mark an order paid.
r.post('/payhere/notify', express.urlencoded({ extended: false, limit: '20kb' }), h((req, res) => {
  const out = payhere.notify(req.body);
  if (!out.ok) { console.error('[payhere] rejected notice'); return res.status(400).send('rejected'); }
  if (out.paid) confirmToBuyer(out.paid);
  res.send('ok');
}));

// Thank-you page data: the browser pixels fire with the SAME event_id the server used, enabling de-duplication.
r.get('/orders/:pid', h((req, res) => {
  const p = C.unsign(req.query.t);
  if (!p || p.oid !== req.params.pid) return res.status(403).json({ error: 'Invalid or expired link' });
  const o = db.get('SELECT * FROM orders WHERE public_id=?', p.oid);
  if (!o) return res.status(404).json({ error: 'Not found' });
  const items = db.all('SELECT product_id id, name, qty quantity, price FROM order_items WHERE order_id=?', o.id);
  const v = T.getVisitor(req);
  if (o.status === 'awaiting_payment' || (o.payment_method === 'card_hosted' && !['paid', 'chargedback'].includes(o.payment_status) && o.paid_at === null && o.status === 'cancelled')) {
    return res.json({ order_id: o.public_id, total: o.total, currency: o.currency, status: o.status, items, payment_method: o.payment_method, payment_status: o.payment_status, pay: o.status === 'awaiting_payment' && payhere.enabled() ? payhere.form(o, automation.origin(), req.query.t) : null });
  }
  if (o.payment_method === 'card_hosted' && o.payment_status === 'paid') recordPurchase(req, res, o, db.get('SELECT * FROM customers WHERE id=?', o.customer_id));
  let user;
  if (v?.consent_marketing && o.customer_id) { const c = db.get('SELECT * FROM customers WHERE id=?', o.customer_id); user = c && userHashes(req, c); }
  res.json({ order_id: o.public_id, total: o.total, currency: o.currency, status: o.status, items, payment_method: o.payment_method, preorder_time: o.preorder ? commerce.PREORDER.text : undefined,
    event: { id: o.event_id, name: 'purchase', transaction_id: o.public_id, value: o.total, currency: o.currency, items, user } });
}));

// ---------- enquiries & back in stock ----------
r.post('/enquiry', authLimit, h((req, res) => {
  const b = req.body || {};
  if (!b.message || String(b.message).trim().length < 3) return res.status(400).json({ error: 'Please write a message' });
  const v = T.getVisitor(req);
  const { customer } = crm.create({ name: b.name, email: b.email, phone: b.phone, consents: consentsFrom(b.consents), via: 'enquiry' }, v?.id || null);
  db.run('INSERT INTO enquiries(ts,customer_id,visitor_id,name_enc,email_enc,phone_enc,message_enc,product_id) VALUES(?,?,?,?,?,?,?,?)', Date.now(), customer.id, v?.id || null, C.encrypt(b.name), C.encrypt(C.normEmail(b.email)), b.phone ? C.encrypt(C.normPhone(b.phone)) : null, C.encrypt(String(b.message).slice(0, 2000)), b.product_id || null);
  const ev = T.serverEvent(req, res, 'generate_lead', { productId: b.product_id, props: { user: userHashes(req, customer) }, path: pathOf(req) });
  res.json({ ok: true, event: { id: ev.event_id, name: 'generate_lead' } });
}));
r.post('/back-in-stock', authLimit, h((req, res) => {
  const p = db.get('SELECT * FROM products WHERE id=?', req.body?.product_id);
  if (!p) return res.status(404).json({ error: 'Product not found' });
  const cust = crm.currentCustomer(req);
  let email = cust ? C.decrypt(cust.email_enc) : C.normEmail(req.body?.email);
  if (!C.isEmail(email)) return res.status(400).json({ error: 'A valid email is required' });
  let channel = ['sms', 'whatsapp'].includes(req.body?.channel) && cust ? req.body.channel : 'email';
  const eh = C.blind(email);
  if (!db.get('SELECT 1 x FROM back_in_stock WHERE product_id=? AND email_hash=? AND channel=? AND notified_at IS NULL', p.id, eh, channel))
    db.run('INSERT INTO back_in_stock(product_id,customer_id,email_enc,email_hash,channel,created_at) VALUES(?,?,?,?,?,?)', p.id, cust?.id || null, C.encrypt(email), eh, channel, Date.now());
  res.json({ ok: true });
}));

r.get('/unsubscribe', h((req, res) => {
  const ok = automation.unsubscribe(String(req.query.t || ''), req.query.ch);
  res.type('html').send(`<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width"><body style="background:#F5EFE6;color:#23211C;font-family:Inter Tight,Inter,system-ui;max-width:480px;margin:15vh auto;padding:0 20px"><h2>${ok ? 'You have been unsubscribed' : 'Link not valid'}</h2><p>${ok ? 'We will not send you marketing messages any more. You can change this any time in your account.' : 'This unsubscribe link is invalid or has already been used.'}</p>`);
}));

module.exports = r;
