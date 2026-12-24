'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const H = require('./helpers');
const { Client, db, pv } = H;
const ALL = { analytics: true, recording: true, marketing: true, personalisation: true };
before(H.start); after(H.stop);
const count = (sql, ...a) => db.get(sql, ...a).n;

test('no tracking happens before the visitor gives analytics consent', async () => {
  const c = new Client();
  const r = await c.collect([pv('/')]);
  assert.equal(r.json.ok, false);
  assert.equal(c.jar.pa_vid, undefined, 'no visitor cookie before consent');
  const rej = new Client(); await rej.consent({ analytics: false, recording: false, marketing: false, personalisation: false });
  assert.equal((await rej.collect([pv('/')])).json.ok, false, 'reject-all means nothing is stored');
});

test('Global Privacy Control forces marketing consent off', async () => {
  const c = new Client({ 'sec-gpc': '1' });
  const r = await c.consent(ALL);
  assert.equal(r.json.marketing, false); assert.equal(r.json.analytics, true);
});

test('with consent: server issues cookies, geo/UA are derived, raw IP is never stored', async () => {
  const c = new Client({ 'x-forwarded-for': '86.98.10.77' }); await c.consent(ALL);
  const r = await c.collect([pv('/?utm_source=newsletter&utm_medium=email&utm_campaign=eid')]);
  assert.equal(r.json.ok, true); assert.ok(c.jar.pa_vid && c.jar.pa_sid);
  const s = db.get('SELECT * FROM sessions WHERE id=?', r.json.sid);
  assert.equal(s.campaign, 'eid'); assert.equal(s.channel, 'Email'); assert.equal(s.browser, 'Chrome');
  const dump = JSON.stringify(db.all("SELECT * FROM sessions")) + JSON.stringify(db.all('SELECT * FROM visitors'));
  assert.ok(!dump.includes('86.98.10.77'), 'IP address must not be persisted');
});

test('browser cannot forge business events (purchase, add_to_cart...)', async () => {
  const c = new Client(); await c.consent(ALL);
  await c.collect([pv('/'), { t: 'ev', name: 'purchase', path: '/', props: { value: 99999 } }, { t: 'ev', name: 'add_to_cart', path: '/', props: { product_id: 'x' } }, { t: 'ev', name: 'view_item', path: '/product/x', props: { product_id: 'noor-al-layl' } }]);
  const vid = c.jar.pa_vid;
  assert.equal(count("SELECT COUNT(*) n FROM events WHERE visitor_id=? AND name IN ('purchase','add_to_cart')", vid), 0);
  assert.equal(count("SELECT COUNT(*) n FROM events WHERE visitor_id=? AND name='view_item'", vid), 1);
});

test('duplicate event_id is stored once', async () => {
  const c = new Client(); await c.consent(ALL);
  const e = { t: 'ev', name: 'view_item', path: '/product/noor-al-layl', id: 'dup_event_' + Date.now(), props: { product_id: 'noor-al-layl' } };
  await c.collect([pv('/'), e]); await c.collect([e]);
  assert.equal(count('SELECT COUNT(*) n FROM events WHERE event_id=?', e.id), 1);
});

test('server-side purchase: stock decrements, attribution is snapshotted, purchase event is stored', async () => {
  const c = new Client(); await c.consent(ALL);
  await c.collect([pv('/?utm_source=google&utm_medium=cpc&utm_campaign=brand&gclid=zz1')]);
  const before = db.get("SELECT stock FROM products WHERE id='noor-al-layl'").stock;
  assert.equal((await c.post('/api/store/cart/items', { product_id: 'noor-al-layl', qty: 2 })).status, 200);
  const o = await c.post('/api/store/checkout/complete', { name: 'Test Buyer', email: 'buyer1@example.com', phone: '+94770000001', address: { line1: 'a', city: 'Colombo' }, payment_method: 'cod', consents: { email: true } });
  assert.equal(o.status, 200, o.text);
  assert.equal(db.get("SELECT stock FROM products WHERE id='noor-al-layl'").stock, before - 2);
  const ord = db.get('SELECT * FROM orders ORDER BY id DESC LIMIT 1');
  assert.equal(ord.ft_campaign, 'brand'); assert.equal(ord.lt_source, 'google');
  assert.equal(count("SELECT COUNT(*) n FROM events WHERE name='purchase' AND visitor_id=?", c.jar.pa_vid), 1);
  db.run("UPDATE products SET stock=2, active=1 WHERE id='cuir-andalou'");
  assert.equal((await c.post('/api/store/cart/items', { product_id: 'cuir-andalou', qty: 5 })).status, 409, 'cannot oversell');
});

test('identity linking only with personalisation consent; unlinks on withdrawal', async () => {
  const noP = new Client(); await noP.consent({ analytics: true, recording: false, marketing: false, personalisation: false });
  await noP.collect([pv('/')]);
  await noP.post('/api/store/auth/register', { name: 'No Link', email: 'nolink@example.com', password: 'longpassword1' });
  const cid1 = db.get("SELECT id FROM customers WHERE email_hash IS NOT NULL ORDER BY id DESC LIMIT 1").id;
  assert.equal(count('SELECT COUNT(*) n FROM visitors WHERE customer_id=?', cid1), 0, 'not linked without consent');

  const yes = new Client(); await yes.consent(ALL); await yes.collect([pv('/'), { t: 'ev', name: 'view_item', path: '/product/x', props: { product_id: 'noor-al-layl' } }]);
  const reg = await yes.post('/api/store/auth/register', { name: 'Linked', email: 'linked@example.com', password: 'longpassword1' });
  assert.equal(reg.status, 200);
  const cid2 = db.get('SELECT id FROM customers ORDER BY id DESC LIMIT 1').id;
  assert.equal(count('SELECT COUNT(*) n FROM visitors WHERE customer_id=?', cid2), 1, 'linked with consent');
  await yes.consent({ analytics: true, recording: false, marketing: false, personalisation: false });
  assert.equal(count('SELECT COUNT(*) n FROM visitors WHERE customer_id=?', cid2), 0, 'unlinked when personalisation withdrawn');
});

test('customer PII is encrypted at rest', async () => {
  const c = new Client(); await c.consent(ALL);
  await c.post('/api/store/auth/register', { name: 'Zainab Plaintext Probe', email: 'zprobe@example.com', phone: '+94779998877', password: 'longpassword1' });
  db.exec?.('PRAGMA wal_checkpoint(TRUNCATE)');
  let blob = ''; for (const f of fs.readdirSync(H.dir)) if (/\.db(-wal)?$/.test(f) || f.includes('sqlite')) blob += fs.readFileSync(path.join(H.dir, f)).toString('latin1');
  assert.ok(blob.length > 1000, 'found database files');
  for (const s of ['zprobe@example.com', 'Zainab Plaintext Probe', '+94779998877', 'longpassword1']) assert.ok(!blob.includes(s), s + ' is in plaintext');
});

test('recordings: needs recording consent, and typed input text is blanked by the server', async () => {
  const no = new Client(); await no.consent({ analytics: true, recording: false, marketing: false, personalisation: false }); await no.collect([pv('/')]);
  const r0 = await no.post('/api/t/recording', { rid: 'rec_no_consent_1', seq: 0, path: '/', events: [{ type: 3, data: { source: 5, text: 'x' } }] });
  assert.equal(r0.json.ok, false);
  const c = new Client(); await c.consent(ALL); await c.collect([pv('/')]);
  const r = await c.post('/api/t/recording', { rid: 'rec_consent_0001', seq: 0, path: '/', events: [{ type: 4, data: {} }, { type: 3, data: { source: 5, text: 'my-secret-otp-123456', id: 4 } }] });
  assert.equal(r.json.ok, true);
  const a = await H.admin(); const got = await a.get('/api/admin/recordings/rec_consent_0001');
  const txt = JSON.stringify(got.json);
  assert.ok(!txt.includes('my-secret-otp'), 'typed text must never be stored');
});

test('RBAC: analyst sees masked PII and is denied sensitive routes', async () => {
  const owner = await H.admin();
  const mk = await owner.post('/api/admin/users', { email: 'analyst@example.com', name: 'An', role: 'analyst', password: 'analyst-password-1' });
  assert.equal(mk.status, 200, mk.text);
  const an = await H.admin('analyst@example.com', 'analyst-password-1');
  assert.equal((await an.get('/api/admin/overview')).status, 200);
  for (const u of ['/api/admin/users', '/api/admin/settings', '/api/admin/recordings', '/api/admin/audit']) assert.equal((await an.get(u)).status, 403, u + ' must be forbidden');
  assert.equal((await an.post('/api/admin/privacy/dsr', { type: 'delete', email: 'x@example.com' })).status, 403);
  const list = await an.get('/api/admin/customers');
  if (list.status === 200 && list.json.rows?.length) assert.ok(!JSON.stringify(list.json.rows).includes('buyer1@example.com'), 'email must be masked for analyst');
  assert.equal((await new Client().get('/api/admin/overview')).status, 401, 'unauthenticated');
  const noCsrf = new Client(); noCsrf.jar = { ...an.jar };
  assert.notEqual((await noCsrf.post('/api/admin/segments/recompute')).status, 200, 'state change needs CSRF header');
});

test('admin login locks out after repeated failures', async () => {
  const owner = await H.admin();
  await owner.post('/api/admin/users', { email: 'locktest@example.com', name: 'L', role: 'support', password: 'lock-test-password-1' });
  const c = new Client({ 'x-admin-csrf': '1' });
  for (let i = 0; i < 5; i++) await c.post('/api/admin/login', { email: 'locktest@example.com', password: 'wrong' + i });
  const r = await c.post('/api/admin/login', { email: 'locktest@example.com', password: 'lock-test-password-1' });
  assert.notEqual(r.status, 200, 'correct password must be refused while locked');
});

test('CSV export neutralises spreadsheet formulas', () => {
  const U = require('../server/services/util');
  const csv = U.toCsv([{ a: '=HYPERLINK("http://evil")', b: '+1+1', c: '@SUM(A1)', d: 'normal' }], [{ k: 'a', label: 'a' }, { k: 'b', label: 'b' }, { k: 'c', label: 'c' }, { k: 'd', label: 'd' }]);
  const line = csv.split('\n')[1];
  assert.ok(!/(^|,)"?[=+@]/.test(line), line);
});

test('abandonment, segments, and consent-checked reminders', async () => {
  const owner = await H.admin();
  const c = new Client(); await c.consent(ALL); await c.collect([pv('/')]);
  await c.post('/api/store/auth/register', { name: 'Cart Person', email: 'cartperson@example.com', password: 'longpassword1', consents: { email: true } });
  await c.post('/api/store/cart/items', { product_id: 'cuir-andalou', qty: 1 });
  db.run('UPDATE carts SET updated_at=?', Date.now() - 5 * 3600e3);
  db.run('UPDATE checkouts SET updated_at=?', Date.now() - 5 * 3600e3);
  const j = await owner.post('/api/admin/system/run-jobs');
  assert.equal(j.status, 200, j.text);
  const carts = await owner.get('/api/admin/carts?status=abandoned');
  assert.ok(carts.json.rows.length >= 1, 'abandoned cart detected from real data');
  const q = db.all("SELECT * FROM outbox WHERE kind='abandoned_cart'");
  assert.ok(q.length >= 1);
  // withdraw email consent -> queued message must be cancelled / not delivered
  await c.put('/api/store/auth/me', { consents: { email: false } });
  await owner.post('/api/admin/system/run-jobs');
  assert.equal(count("SELECT COUNT(*) n FROM outbox WHERE status IN ('sent','dry_run') AND customer_id=(SELECT id FROM customers WHERE name_enc IS NOT NULL ORDER BY id DESC LIMIT 1) AND kind='abandoned_cart'"), 0, 'no message after opt-out');
});

test('data export and erasure remove personal data and linked browsing', async () => {
  const c = new Client(); await c.consent(ALL); await c.collect([pv('/')]);
  await c.post('/api/store/auth/register', { name: 'Erase Me', email: 'eraseme@example.com', password: 'longpassword1' });
  const ex = await c.get('/api/store/auth/export'); assert.equal(ex.status, 200); assert.ok(JSON.stringify(ex.json).includes('Erase Me'));
  const vid = c.jar.pa_vid;
  const del = await c.del('/api/store/auth/me', { password: 'longpassword1' }); assert.ok([200, 204].includes(del.status), del.text);
  assert.equal(count("SELECT COUNT(*) n FROM customers WHERE email_hash=?", require('../server/crypto').blind(require('../server/crypto').normEmail('eraseme@example.com'))), 0);
  assert.equal(count('SELECT COUNT(*) n FROM events WHERE visitor_id=? AND customer_id IS NOT NULL', vid), 0);
});

test('visitor can delete their own anonymous analytics data', async () => {
  const c = new Client(); await c.consent(ALL); await c.collect([pv('/'), pv('/cart')]);
  const vid = c.jar.pa_vid; assert.ok(count('SELECT COUNT(*) n FROM events WHERE visitor_id=?', vid) > 0);
  await c.post('/api/t/forget');
  assert.equal(count('SELECT COUNT(*) n FROM events WHERE visitor_id=?', vid), 0);
});

test('dashboard numbers equal what is in the database', async () => {
  const owner = await H.admin();
  const o = (await owner.get('/api/admin/overview?from=2020-01-01&to=2030-01-01')).json;
  const orders = count("SELECT COUNT(*) n FROM orders WHERE status!='cancelled'");
  const rev = db.get("SELECT COALESCE(SUM(total),0) n FROM orders WHERE status!='cancelled'").n;
  const flat = JSON.stringify(o);
  assert.ok(flat.includes(String(orders)) && flat.includes(String(rev)), 'overview orders/revenue must match DB: ' + flat.slice(0, 300));
});

test('repeat-buyer segment is computed from real orders', async () => {
  const owner = await H.admin();
  const c = new Client(); await c.consent(ALL); await c.collect([pv('/')]);
  for (let i = 0; i < 2; i++) {
    await c.post('/api/store/cart/items', { product_id: 'vanille-souk', qty: 1 });
    const o = await c.post('/api/store/checkout/complete', { name: 'Repeat Buyer', email: 'repeat@example.com', phone: '0770000002', address: { line1: 'a', city: 'Colombo' }, payment_method: 'cod' });
    assert.equal(o.status, 200, o.text);
  }
  await owner.post('/api/admin/segments/recompute');
  const m = await owner.get('/api/admin/segments/repeat_buyers/members');
  assert.ok(m.json.total >= 1, 'repeat buyer found: ' + m.text.slice(0, 200));
});

test('admin can add and edit a product; it appears in the shop; bad input is rejected', async () => {
  const owner = await H.admin();
  const bad = await owner.post('/api/admin/products', { name: 'X', brand: 'B', price: -5 });
  assert.equal(bad.status, 400);
  assert.equal((await owner.post('/api/admin/products', { name: 'Bad Img', brand: 'B', price: 10, image_url: 'javascript:alert(1)' })).status, 400);
  const add = await owner.post('/api/admin/products', { name: 'Test Oud Royale', brand: 'Test House', price: 555, stock: 7, family: 'Oud', category: 'Oud & Attar', top_notes: 'Saffron, Rose', image_url: 'https://example.com/a.jpg' });
  assert.equal(add.status, 200, add.text);
  const shop = await new Client().get('/api/store/products/' + add.json.id);
  assert.equal(shop.status, 200); const sp = shop.json.product; assert.equal(sp.price, 555); assert.deepEqual(sp.notes.top, ['Saffron', 'Rose']); assert.equal(sp.image, 'https://example.com/a.jpg');
  assert.equal((await owner.put('/api/admin/products/' + add.json.id, { price: 600, stock: 3, active: false })).status, 200);
  assert.equal((await new Client().get('/api/store/products/' + add.json.id)).status, 404, 'hidden product is not sold');
  const an = await H.admin('analyst@example.com', 'analyst-password-1');
  assert.equal((await an.post('/api/admin/products', { name: 'Nope', brand: 'B', price: 1 })).status, 403);
});

test('multiple pictures: upload is validated, gallery is stored in order, uploads are served safely', async () => {
  const owner = await H.admin();
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  const up = async (body, type) => fetch(H.getBase() + '/api/admin/uploads', { method: 'POST', headers: { 'content-type': type, 'x-admin-csrf': '1', cookie: Object.entries(owner.jar).map(([k, v]) => `${k}=${v}`).join('; ') }, body });
  const ok = await up(png, 'image/png'); assert.equal(ok.status, 200); const { url } = await ok.json(); assert.match(url, /^\/uploads\/[a-f0-9]{24}\.png$/);
  assert.equal((await up(Buffer.from('<svg onload=alert(1)>'), 'image/png')).status, 400, 'fake image rejected');
  assert.equal((await up(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'image/svg+xml')).status, 400, 'svg not accepted');
  const served = await fetch(H.getBase() + url); assert.equal(served.status, 200); assert.equal(served.headers.get('x-content-type-options'), 'nosniff'); assert.match(served.headers.get('content-type'), /image\/png/);
  const add = await owner.post('/api/admin/products', { name: 'Gallery Test', brand: 'B', price: 99, stock: 5, images: [url, 'https://example.com/b.jpg', 'https://example.com/c.jpg'] });
  assert.equal(add.status, 200, add.text);
  const p = (await new Client().get('/api/store/products/' + add.json.id)).json.product;
  assert.deepEqual(p.images, [url, 'https://example.com/b.jpg', 'https://example.com/c.jpg']); assert.equal(p.image, url);
  assert.equal((await owner.post('/api/admin/products', { name: 'Too Many', brand: 'B', price: 1, images: Array(9).fill('https://example.com/x.jpg') })).status, 400);
  assert.equal((await owner.post('/api/admin/products', { name: 'Evil', brand: 'B', price: 1, images: ['/uploads/../../etc/passwd'] })).status, 400);
  const plain = await owner.post('/api/admin/products', { name: 'No Pics', brand: 'B', price: 1 });
  assert.deepEqual((await new Client().get('/api/store/products/' + plain.json.id)).json.product.images, ['/img/' + plain.json.id + '.svg']);
});

test('admin can delete a product; carts and wishlists are cleaned, RBAC enforced', async () => {
  const owner = await H.admin();
  const add = await owner.post('/api/admin/products', { name: 'Delete Me', brand: 'B', price: 10, stock: 3 });
  const id = add.json.id;
  const c = new Client(); await c.consent(ALL);
  assert.equal((await c.post('/api/store/cart/items', { product_id: id, qty: 1 })).status, 200);
  const an = await H.admin('analyst@example.com', 'analyst-password-1');
  assert.equal((await an.del('/api/admin/products/' + id)).status, 403);
  assert.equal((await owner.del('/api/admin/products/' + id)).status, 200);
  assert.equal((await new Client().get('/api/store/products/' + id)).status, 404);
  assert.equal(db.get('SELECT COUNT(*) n FROM cart_items WHERE product_id=?', id).n, 0);
  assert.equal((await owner.del('/api/admin/products/' + id)).status, 404);
});

test('shop can be filtered by brand and brand browsing feeds interest', async () => {
  const c = new Client(); await c.consent(ALL);
  const all = (await c.get('/api/store/products')).json.products, brands = (await c.get('/api/store/facets')).json.brands;
  assert.ok(brands.length >= 2);
  const only = (await c.get('/api/store/products?brand=' + encodeURIComponent(brands[0]))).json.products;
  assert.ok(only.length > 0 && only.length < all.length && only.every((p) => p.brand === brands[0]));
  await c.collect([pv('/'), { t: 'ev', name: 'view_item_list', path: '/', props: { list: 'filter', brand: brands[0] } }]);
  assert.ok(count("SELECT COUNT(*) n FROM affinities WHERE dim='brand' AND key=? AND owner_id=?", brands[0], c.jar.pa_vid) >= 1);
});

test('order confirmation email is queued for the buyer even without marketing consent, and carries the bill', async () => {
  const automation = require('../server/services/automation');
  const c = new Client(); await c.consent(ALL);
  assert.equal((await c.post('/api/store/cart/items', { product_id: 'citrus-medina', qty: 2 })).status, 200);
  const email = 'confirm.me@example.com';
  const o = await c.post('/api/store/checkout/complete', { name: 'Nimali Perera', email, phone: '+94771234567', address: { line1: '12 Galle Road', city: 'Colombo', country: 'Sri Lanka' }, payment_method: 'cod', consents: { email: false } });
  assert.equal(o.status, 200, o.text);
  await automation.processOutbox(20);
  const row = db.get("SELECT * FROM outbox WHERE kind='order_confirmation' AND channel='email' AND ref=?", 'order:' + o.json.order_id);
  assert.ok(row, 'confirmation queued');
  assert.ok(['dry_run', 'sent'].includes(row.status), 'processed, not skipped: ' + row.status);
  for (const t of [o.json.order_id, 'Nimali', 'Citrus Medina', '2 x', 'LKR', '12 Galle Road', 'Colombo', 'Cash on delivery', 'TOTAL']) assert.ok((row.subject + row.body).includes(t), 'email contains ' + t);
  assert.ok(!/unsubscribe/i.test(row.body), 'service message has no marketing footer');
  assert.equal(db.all("SELECT 1 FROM outbox WHERE kind='order_confirmation' AND channel='email' AND ref=?", 'order:' + o.json.order_id).length, 1, 'only one email per order');
});

test('order confirmation SMS goes to the delivery number, local 077 format works, phone is required', async () => {
  const automation = require('../server/services/automation'), cfg = require('../server/config');
  const c = new Client(); await c.consent(ALL);
  assert.equal((await c.post('/api/store/cart/items', { product_id: 'citrus-medina', qty: 1 })).status, 200);
  const order = { name: 'Kasun Silva', email: 'sms.me@example.com', address: { line1: '5 Kandy Road', city: 'Kandy', country: 'Sri Lanka' }, payment_method: 'cod', consents: { sms: false } };
  for (const phone of [undefined, '12']) { const r = await c.post('/api/store/checkout/complete', { ...order, phone }); assert.equal(r.status, 400); assert.match(r.text, /mobile number/); }
  const real = global.fetch, sent = []; const keep = { u: cfg.NOTIFYLK_USER_ID, k: cfg.NOTIFYLK_API_KEY, s: cfg.NOTIFYLK_SENDER_ID };
  Object.assign(cfg, { NOTIFYLK_USER_ID: '1', NOTIFYLK_API_KEY: 'k', NOTIFYLK_SENDER_ID: 'CeylonDusk' });
  global.fetch = async (url, o) => { if (!String(url).includes('notify.lk')) return real(url, o); sent.push(new URLSearchParams(o.body.toString())); return { ok: true, json: async () => ({ status: 'success' }) }; };
  try {
    const o = await c.post('/api/store/checkout/complete', { ...order, phone: '077 555 1234' });
    assert.equal(o.status, 200, o.text);
    await new Promise((r) => setTimeout(r, 200)); await automation.processOutbox(20);
    const mine = sent.filter((p) => p.get('message').includes(o.json.order_id));
    assert.equal(mine.length, 1, 'exactly one SMS');
    assert.equal(mine[0].get('to'), '94775551234');
    const msg = mine[0].get('message'); assert.match(msg, /LKR/); assert.match(msg, /cash on delivery/);
    assert.ok(/^[\x20-\x7e]*$/.test(msg) && msg.length <= 160, `one plain SMS part, got ${msg.length}: ${msg}`);
    assert.equal(db.get("SELECT status FROM outbox WHERE kind='order_confirmation' AND channel='sms' AND ref=?", 'order:' + o.json.order_id).status, 'sent');
  } finally { global.fetch = real; Object.assign(cfg, { NOTIFYLK_USER_ID: keep.u, NOTIFYLK_API_KEY: keep.k, NOTIFYLK_SENDER_ID: keep.s }); }
});

test('orders page: list, status changes, cancel restocks once, failed SMS shows the reason and can be resent', async () => {
  const cfg = require('../server/config');
  const owner = await H.admin(), c = new Client(); await c.consent(ALL);
  const keep = { u: cfg.NOTIFYLK_USER_ID, k: cfg.NOTIFYLK_API_KEY, s: cfg.NOTIFYLK_SENDER_ID }, real = global.fetch; let ok = false;
  Object.assign(cfg, { NOTIFYLK_USER_ID: '1', NOTIFYLK_API_KEY: 'secretkey', NOTIFYLK_SENDER_ID: 'X' });
  global.fetch = async (url, o) => (!String(url).includes('notify.lk') ? real(url, o) : { ok, status: ok ? 200 : 400, json: async () => (ok ? { status: 'success' } : { status: 'error', errors: ['Invalid sender secretkey'] }) });
  try {
    const stock = () => db.get("SELECT stock FROM products WHERE id='citrus-medina'").stock, before = stock();
    await c.post('/api/store/cart/items', { product_id: 'citrus-medina', qty: 2 });
    const o = await c.post('/api/store/checkout/complete', { name: 'Order Person', email: 'orders.page@example.com', phone: '0775550000', address: { line1: '9 Temple Rd', city: 'Galle', country: 'Sri Lanka' }, payment_method: 'cod' });
    const pid = o.json.order_id; await new Promise((r) => setTimeout(r, 200));
    const find = async () => (await owner.get('/api/admin/orders')).json.rows.find((x) => x.order_id === pid);
    let row = await find();
    assert.equal(row.phone, '+94775550000'); assert.match(row.address, /9 Temple Rd, Galle/); assert.equal(row.items[0].qty, 2);
    assert.equal(row.sms[0].status, 'failed'); assert.match(row.sms[0].error, /Invalid sender/); assert.ok(!row.sms[0].error.includes('secretkey'), 'API key never shown');
    ok = true; assert.equal((await owner.post(`/api/admin/orders/${pid}/resend-sms`, { id: row.sms[0].id })).json.status, 'sent');
    assert.equal((await owner.post(`/api/admin/orders/${pid}/resend-sms`, { id: row.sms[0].id })).status, 409, 'never sent twice');
    const put = (status) => owner.req('PUT', `/api/admin/orders/${pid}/status`, { status });
    assert.equal((await put('shipped')).status, 200); assert.equal((await find()).status, 'shipped'); assert.equal((await put('nonsense')).status, 400);
    assert.equal(stock(), before - 2); assert.equal((await put('cancelled')).status, 200); assert.equal(stock(), before);
    assert.equal((await put('cancelled')).status, 200); assert.equal(stock(), before, 'restocked once'); assert.equal((await put('confirmed')).status, 409);
    const sms = (await find()).sms; // confirmed + shipped + cancelled, each once
    assert.deepEqual(sms.map((x) => [x.kind, x.status]), [['order_confirmation', 'sent'], ['order_shipped', 'sent'], ['order_cancelled', 'sent']]);
    for (const m of db.all("SELECT body FROM outbox WHERE channel='sms' AND ref=?", 'order:' + pid)) assert.ok(/^[\x20-\x7e]{20,160}$/.test(m.body) && m.body.includes(pid), m.body);
    assert.match(db.get("SELECT body FROM outbox WHERE kind='order_shipped' AND ref=?", 'order:' + pid).body, /keep LKR .* ready/);
    // back-and-forth does not repeat; two senders at once deliver once
    await c.post('/api/store/cart/items', { product_id: 'citrus-medina', qty: 1 });
    const o2 = (await c.post('/api/store/checkout/complete', { name: 'Order Person', email: 'orders.page@example.com', phone: '0775550000', address: { line1: '9 Temple Rd', city: 'Galle' }, payment_method: 'cod' })).json.order_id;
    for (const st of ['packed', 'shipped', 'packed', 'shipped', 'delivered']) assert.equal((await owner.req('PUT', `/api/admin/orders/${o2}/status`, { status: st })).status, 200);
    assert.deepEqual((await owner.get('/api/admin/orders')).json.rows.find((x) => x.order_id === o2).sms.map((x) => x.kind), ['order_confirmation', 'order_packed', 'order_shipped', 'order_delivered']);
    const automation = require('../server/services/automation'); let calls = 0; const f = global.fetch; global.fetch = async (...x) => { if (String(x[0]).includes('notify.lk')) calls++; return f(...x); };
    db.run("UPDATE outbox SET status='queued' WHERE kind='order_packed' AND ref=?", 'order:' + o2); await Promise.all([automation.processOutbox(50), automation.processOutbox(50)]); assert.equal(calls, 1, 'claimed once');
    assert.equal((await c.get('/api/admin/orders')).status, 401);
  } finally { global.fetch = real; Object.assign(cfg, { NOTIFYLK_USER_ID: keep.u, NOTIFYLK_API_KEY: keep.k, NOTIFYLK_SENDER_ID: keep.s }); }
});

test('order SMS texts: website link, one SMS part even for big totals, untouched old texts upgraded, owner edits kept', () => {
  const A = require('../server/services/automation'); const keep = process.env.RENDER_EXTERNAL_URL; process.env.RENDER_EXTERNAL_URL = 'https://ceylondusk.onrender.com';
  try {
    db.run("UPDATE message_templates SET body='{{shop_name}}: Your order {{order_id}} is packed and will be shipped soon.' WHERE key='order_packed.sms'");
    db.run("UPDATE message_templates SET body='my own words' WHERE key='order_delivered.sms'");
    A.seedTemplates();
    assert.match(A.template('order_packed', 'sms').body, /shop_url_plain/); assert.equal(A.template('order_delivered', 'sms').body, 'my own words');
    db.run('UPDATE message_templates SET body=? WHERE key=?', A.DEFAULT_TEMPLATES['order_delivered.sms'][1], 'order_delivered.sms');
    const id = db.run("INSERT INTO customers(status) VALUES('active')").lastInsertRowid;
    for (const status of ['packed', 'shipped', 'out_for_delivery', 'delivered', 'cancelled']) {
      assert.ok(A.onOrderStatus({ public_id: 'ORD-LONGTEST123', status, currency: 'LKR', total: 1234500, payment_method: 'cod', ship_phone_enc: 'x', customer_id: id }));
      const b = db.get("SELECT body FROM outbox WHERE channel='sms' AND kind=? AND ref='order:ORD-LONGTEST123'", 'order_' + status).body;
      assert.ok(b.endsWith('https://ceylondusk.onrender.com') && b.length <= 160 && !b.includes('{{'), b.length + ' ' + b);
    }
    db.run("DELETE FROM outbox WHERE ref='order:ORD-LONGTEST123'"); db.run('DELETE FROM customers WHERE id=?', id);
  } finally { if (keep === undefined) delete process.env.RENDER_EXTERNAL_URL; else process.env.RENDER_EXTERNAL_URL = keep; }
});

test('card payment (PayHere): hidden until connected, unpaid is never confirmed, only a genuine notice confirms, unpaid orders expire', async () => {
  const cfg = require('../server/config'), PH = require('../server/services/payhere'); const c = new Client(); await c.consent(ALL); const owner = await H.admin();
  const stock = () => db.get("SELECT stock FROM products WHERE id='citrus-medina'").stock;
  const add = () => c.post('/api/store/cart/items', { product_id: 'citrus-medina', qty: 1 });
  const buy = () => c.post('/api/store/checkout/complete', { name: 'Card Buyer', email: 'card@example.com', phone: '0771112222', address: { line1: '1 Rd', city: 'Colombo' }, payment_method: 'card_hosted' });
  await add(); assert.equal((await c.post('/api/store/checkout/start', {})).json.card_enabled, false); assert.equal((await buy()).status, 400);
  Object.assign(cfg, { PAYHERE_MERCHANT_ID: '121XXXX', PAYHERE_MERCHANT_SECRET: 'topsecret' });
  try {
    const revenue = async () => (await owner.get('/api/admin/overview')).json.kpis.revenue, r0 = await revenue(), s0 = stock();
    const o = await buy(); assert.equal(o.status, 200, o.text); const id = o.json.order_id, f = o.json.pay.fields;
    assert.ok(!o.text.includes('topsecret')); assert.match(f.amount, /^\d+\.\d\d$/); assert.equal(f.hash, PH.md5('121XXXX' + id + f.amount + 'LKR' + PH.md5('topsecret')));
    const row = () => db.get('SELECT * FROM orders WHERE public_id=?', id), msgs = () => db.get("SELECT COUNT(*) n FROM outbox WHERE ref=?", 'order:' + id).n;
    assert.equal(row().status, 'awaiting_payment'); assert.equal(msgs(), 0, 'no confirmation before payment'); assert.equal(await revenue(), r0); assert.equal(stock(), s0 - 1);
    assert.equal((await owner.req('PUT', `/api/admin/orders/${id}/status`, { status: 'shipped' })).status, 409);
    const page = await c.get(`/api/store/orders/${id}?t=${encodeURIComponent(o.json.token)}`); assert.equal(page.json.event, undefined); assert.ok(page.json.pay);
    const notice = (oid, amount, code, secret = 'topsecret', cur = 'LKR') => ({ merchant_id: '121XXXX', order_id: oid, payment_id: 'P1', payhere_amount: amount, payhere_currency: cur, status_code: code, md5sig: PH.md5('121XXXX' + oid + amount + cur + code + PH.md5(secret)) });
    const send = async (b) => (await fetch(H.getBase() + '/api/store/payhere/notify', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(b) })).status;
    assert.equal(await send(notice(id, f.amount, '2', 'wrong')), 400, 'forged'); assert.equal(row().status, 'awaiting_payment');
    assert.equal(await send({ ...notice(id, f.amount, '-2'), status_code: '2' }), 400, 'altered status');
    assert.equal(await send(notice(id, '1.00', '2')), 200); assert.equal(row().status, 'awaiting_payment', 'wrong amount is not a payment');
    assert.equal(await send(notice(id, f.amount, '-2')), 200); assert.equal(row().status, 'awaiting_payment');
    assert.equal(await send(notice(id, f.amount, '2')), 200); assert.equal(row().status, 'confirmed'); assert.equal(row().payment_status, 'paid');
    assert.equal(await send(notice(id, f.amount, '2')), 200); assert.equal(msgs(), 2, 'one email and one SMS, even when the notice repeats'); assert.ok(await revenue() > r0);
    assert.ok((await c.get(`/api/store/orders/${id}?t=${encodeURIComponent(o.json.token)}`)).json.event.id);
    await add(); const o2 = await buy(), id2 = o2.json.order_id, s1 = stock(); assert.equal(PH.expireUnpaid(), 0);
    PH.expireUnpaid(Date.now() + 2 * 3600000); assert.equal(stock(), s1 + 1); assert.equal(db.get('SELECT status FROM orders WHERE public_id=?', id2).status, 'cancelled');
    assert.equal(await send(notice(id2, o2.json.pay.fields.amount, '2')), 200); const late = db.get('SELECT * FROM orders WHERE public_id=?', id2); assert.deepEqual([late.status, late.payment_status], ['cancelled', 'paid_after_cancel']);
  } finally { Object.assign(cfg, { PAYHERE_MERCHANT_ID: '', PAYHERE_MERCHANT_SECRET: '' }); }
});

test('shared product links carry the photo, name and price for WhatsApp and other apps', async () => {
  const fs = require('fs'), path = require('path'), cfg = require('../server/config'), base = H.getBase(), keep = process.env.RENDER_EXTERNAL_URL; process.env.RENDER_EXTERNAL_URL = base.replace('http:', 'https:');
  const old = db.get("SELECT * FROM products WHERE id='citrus-medina'"); const get = async (u) => { const r = await fetch(u, { headers: { 'user-agent': 'WhatsApp/2.23' } }); return { r, t: await r.clone().text() }; };
  const tag = (t, k) => (t.match(new RegExp(`(?:property|name)="${k}" content="([^"]*)"`)) || [])[1];
  try {
    db.run("UPDATE products SET image_url=?, images=?, name=?, price=19000 WHERE id='citrus-medina'", '/brand/products/afnan-9pm-1-cut.webp', JSON.stringify(['/brand/products/afnan-9pm-1-cut.webp']), '9 PM <b>"x"');
    const { t } = await get(base + '/product/citrus-medina'); assert.match(tag(t, 'og:title'), /^9 PM &lt;b&gt;&quot;x&quot; by /); assert.ok(!t.includes('<b>"x"')); assert.match(tag(t, 'og:description'), /^LKR 19,000 · /);
    const img = new URL(tag(t, 'og:image')); const r = await fetch(base + img.pathname + img.search), b = Buffer.from(await r.arrayBuffer());
    assert.equal(r.headers.get('content-type'), 'image/jpeg'); assert.ok(b[0] === 0xff && b[1] === 0xd8 && b.length < 300000, 'small jpeg');
    db.run("UPDATE products SET image_url=?, images=? WHERE id='citrus-medina'", 'https://cdn.example.com/a.jpg', '["https://cdn.example.com/a.jpg"]'); assert.equal(tag((await get(base + '/product/citrus-medina')).t, 'og:image'), 'https://cdn.example.com/a.jpg');
    db.run("UPDATE products SET image_url=?, images=? WHERE id='citrus-medina'", '/uploads/../../../etc/passwd', '["/uploads/../../../etc/passwd"]'); assert.match(tag((await get(base + '/product/citrus-medina')).t, 'og:image'), /_shop\.jpg/);
    db.run("UPDATE products SET active=0 WHERE id='citrus-medina'"); assert.equal(tag((await get(base + '/product/citrus-medina')).t, 'og:title'), undefined, 'hidden products leak nothing');
    assert.ok(tag((await get(base + '/')).t, 'og:image')); assert.equal((await fetch(base + '/share/_shop.jpg')).status, 200);
  } finally { db.run('UPDATE products SET image_url=?, images=?, name=?, price=?, active=? WHERE id=?', old.image_url, old.images, old.name, old.price, old.active, old.id); if (keep === undefined) delete process.env.RENDER_EXTERNAL_URL; else process.env.RENDER_EXTERNAL_URL = keep; }
});

test('staff can change ONLY their password, confirmed by an SMS code to the phone the owner registered', async () => {
  const automation = require('../server/services/automation');
  const owner = await H.admin();
  let sms = null, deliver = true; const orig = automation.sendSms;
  automation.sendSms = async (to, text) => { if (!deliver) return false; sms = { to, text }; return true; };
  try {
    assert.equal((await owner.post('/api/admin/users', { email: 'otp.user@example.com', name: 'Mkt', role: 'marketing', password: 'Original-Pass-12345', phone: '+94771112233' })).status, 200);
    assert.equal((await owner.post('/api/admin/users', { email: 'nophone@example.com', name: 'NP', role: 'support', password: 'Original-Pass-12345' })).status, 200);
    assert.equal((await owner.post('/api/admin/users', { email: 'badphone@example.com', role: 'support', password: 'Original-Pass-12345', phone: '771112233' })).status, 400, 'phone needs a country code');
    const list = await owner.get('/api/admin/users'); assert.ok(!JSON.stringify(list.json).includes('94771112233'), 'phone is masked in the list');
    const u = await H.admin('otp.user@example.com', 'Original-Pass-12345');
    const nop = await H.admin('nophone@example.com', 'Original-Pass-12345');
    assert.equal((await nop.post('/api/admin/me/password/otp', {})).status, 400, 'no phone, no code');
    // they cannot edit their own profile or anybody else
    const me = db.get("SELECT id FROM admin_users WHERE email='otp.user@example.com'");
    assert.equal((await u.patch('/api/admin/users/' + me.id, { phone: '+94700000000', role: 'owner', name: 'x' })).status, 403);
    assert.equal(db.get('SELECT role FROM admin_users WHERE id=?', me.id).role, 'marketing');
    // SMS provider down / dry run: never reveals a code, stores nothing
    deliver = false; const down = await u.post('/api/admin/me/password/otp', {});
    assert.equal(down.status, 503); assert.equal(db.get('SELECT COUNT(*) n FROM admin_otps WHERE user_id=?', me.id).n, 0); deliver = true;
    const ask = await u.post('/api/admin/me/password/otp', {});
    assert.equal(ask.status, 200); assert.equal(sms.to, '+94771112233');
    const code = sms.text.match(/\b(\d{6})\b/)[1];
    assert.ok(!JSON.stringify(ask.json).includes(code) && !JSON.stringify(ask.json).includes('94771112233'), 'code and full number never returned');
    assert.equal((await u.post('/api/admin/me/password/otp', {})).status, 429, 'cooldown');
    const wrong = code === '000000' ? '111111' : '000000';
    assert.equal((await u.post('/api/admin/me/password', { next: 'Brand-New-Pass-9876', otp: wrong })).status, 400);
    assert.equal((await u.post('/api/admin/me/password', { next: 'short', otp: code })).status, 400);
    assert.equal((await u.post('/api/admin/me/password', { next: 'Original-Pass-12345', otp: code })).status, 400, 'must differ');
    const ok = await u.post('/api/admin/me/password', { next: 'Brand-New-Pass-9876', otp: code });
    assert.equal(ok.status, 200, ok.text);
    await assert.rejects(() => H.admin('otp.user@example.com', 'Original-Pass-12345'));
    await H.admin('otp.user@example.com', 'Brand-New-Pass-9876');
    assert.equal((await u.post('/api/admin/me/password', { next: 'Another-Pass-1234567', otp: code })).status, 400, 'a code works once');
    // too many wrong guesses burn the code
    db.run('UPDATE admin_otps SET last_sent=0 WHERE user_id=?', me.id);
    const u2 = await H.admin('otp.user@example.com', 'Brand-New-Pass-9876');
    assert.equal((await u2.post('/api/admin/me/password/otp', {})).status, 200);
    const real = sms.text.match(/\b(\d{6})\b/)[1], bad = real === '123456' ? '654321' : '123456';
    for (let i = 0; i < 5; i++) await u2.post('/api/admin/me/password', { next: 'Another-Pass-1234567', otp: bad });
    assert.equal((await u2.post('/api/admin/me/password', { next: 'Another-Pass-1234567', otp: real })).status, 400, 'burned after 5 wrong tries');
  } finally { automation.sendSms = orig; }
});

test('SMS goes through the Sri Lankan gateways with the right request, and failures are reported', async () => {
  const cfg = require('../server/config'), automation = require('../server/services/automation');
  const realFetch = global.fetch, saved = { ...cfg }; let seen = null, reply = { ok: true, body: { status: 'success', data: 'Sent' } };
  global.fetch = async (url, init) => { seen = { url, init }; return { ok: reply.ok, status: reply.ok ? 200 : 400, json: async () => reply.body }; };
  try {
    Object.assign(cfg, { NOTIFYLK_USER_ID: '123', NOTIFYLK_API_KEY: 'k', NOTIFYLK_SENDER_ID: 'CeylonDusk' });
    assert.equal(await automation.sendSms('+94771234567', 'code 123456'), true);
    assert.equal(seen.url, 'https://app.notify.lk/api/v1/send');
    const p = new URLSearchParams(seen.init.body); assert.equal(p.get('to'), '94771234567'); assert.equal(p.get('sender_id'), 'CeylonDusk'); assert.equal(p.get('message'), 'code 123456');
    reply = { ok: true, body: { status: 'error', message: 'bad sender' } };
    await assert.rejects(() => automation.sendSms('+94771234567', 'x'), /Notify.lk/);
    Object.assign(cfg, { NOTIFYLK_USER_ID: '', NOTIFYLK_API_KEY: '', NOTIFYLK_SENDER_ID: '', TEXTLK_API_TOKEN: 'tok', TEXTLK_SENDER_ID: 'CeylonDusk' }); reply = { ok: true, body: { status: 'success' } };
    assert.equal(await automation.sendSms('+94771234567', 'hello'), true);
    assert.equal(seen.url, 'https://app.text.lk/api/v3/sms/send'); assert.equal(seen.init.headers.Authorization, 'Bearer tok'); assert.equal(JSON.parse(seen.init.body).recipient, '94771234567');
  } finally { global.fetch = realFetch; Object.assign(cfg, saved); }
});

test('demo products are seeded once: deleting them all does not bring them back on restart', async () => {
  const commerce = require('../server/services/commerce');
  const owner = await H.admin();
  const ids = db.all('SELECT id FROM products').map((r) => r.id);
  for (const id of ids) assert.equal((await owner.del('/api/admin/products/' + id)).status, 200);
  assert.equal(count('SELECT COUNT(*) n FROM products'), 0);
  commerce.seedProducts();
  assert.equal(count('SELECT COUNT(*) n FROM products'), 0, 'must stay empty after restart');
});
