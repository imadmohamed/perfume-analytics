'use strict';
const { test, before, after } = require('node:test'); const assert = require('node:assert/strict');
const H = require('./helpers'); const { Client, db } = H;
const cfg = require('../server/config'), PH = require('../server/services/payhere');
before(H.start); after(H.stop);
const on = () => Object.assign(cfg, { PAYHERE_MERCHANT_ID: '121XXXX', PAYHERE_MERCHANT_SECRET: 's' }), off = () => Object.assign(cfg, { PAYHERE_MERCHANT_ID: '', PAYHERE_MERCHANT_SECRET: '' });
const buy = (c, pm) => c.post('/api/store/checkout/complete', { name: 'Slow Buyer', email: 'pre@example.com', phone: '0771112222', address: { line1: '1 Rd', city: 'Colombo' }, payment_method: pm });

test('listed perfumes: admin edits stay, deleted stays deleted', async () => {
  const owner = await H.admin(), L = require('../server/services/commerce').addListed, has = () => db.get("SELECT price FROM products WHERE id='oud-wood'"); assert.equal(has().price, 96700);
  await owner.put('/api/admin/products/oud-wood', { price: 95000 }); L(); assert.equal(has().price, 95000);
  await owner.del('/api/admin/products/oud-wood'); L(); assert.equal(has(), undefined);
});
test('a perfume that takes 10 to 15 days is ordered like the others: cash or card, one bag, no stock used, time told everywhere', async () => {
  const owner = await H.admin(), c = new Client(), add = (id, qty = 1) => c.post('/api/store/cart/items', { product_id: id, qty });
  const id = (await owner.post('/api/admin/products', { name: 'Far Away Oud', brand: 'X', price: 9000, stock: 0, preorder: true })).json.id, stock = (x = id) => db.get('SELECT stock FROM products WHERE id=?', x).stock;
  const old = await fetch(H.getBase() + '/preorder', { redirect: 'manual' }); assert.equal(old.status, 301); assert.equal(old.headers.get('location'), '/'); assert.doesNotMatch((await c.get('/sitemap.xml')).text, /preorder/);
  for (const u of ['/', '/product/' + id, '/faq', '/delivery-info', '/return-policy', '/cart', '/checkout', '/store.js']) assert.doesNotMatch((await c.get(u)).text, /pre-order/i, u);
  assert.doesNotMatch((await c.get('/')).text, /10–15 days|10 to 15 days/); assert.doesNotMatch((await c.get('/')).text, /introtile/);
  const page = (await c.get('/product/' + id)).text; assert.match(page, /Delivery in 10 to 15 days\. Worth the wait\./); assert.match(page, /straight from the dealer/); assert.doesNotMatch((await c.get('/product/citrus-medina')).text, /Worth the wait/); assert.match(page, /schema\.org\/BackOrder/); assert.match(page, /id="badd"/);
  // cash, together with a perfume in stock
  const had = stock('citrus-medina'); assert.equal((await add('citrus-medina')).status, 200); assert.equal((await add(id, 2)).status, 200); assert.equal((await add(id, 9)).status, 409);
  const s = (await c.post('/api/store/checkout/start')).json; assert.equal(s.cart.preorder, true); assert.equal(s.cart.preorder_time, '10 to 15 days');
  const o = await buy(c, 'cod'); assert.equal(o.status, 200, o.text); const oid = o.json.order_id; assert.equal(stock(), 0); assert.equal(stock('citrus-medina'), had - 1);
  const m = db.all('SELECT channel, body FROM outbox WHERE ref=?', 'order:' + oid); assert.ok(m.length); for (const x of m) { assert.match(x.body, /10 to 15 days/); assert.doesNotMatch(x.body, /pre-order/i); }
  const sms = m.find((x) => x.channel === 'sms'); if (sms) assert.ok(sms.body.length <= 160, 'one SMS');
  const mail = require('../server/services/orderMail').html(db.get('SELECT * FROM orders WHERE public_id=?', oid)); assert.match(mail, /Delivery takes <b>10 to 15 days/); assert.doesNotMatch(mail, /pre-order|is paid/i);
  assert.equal((await c.get(`/api/store/orders/${oid}?t=${encodeURIComponent(o.json.token)}`)).json.preorder_time, '10 to 15 days');
  const row = (await owner.get('/api/admin/orders')).json.rows.find((x) => x.order_id === oid); assert.ok(row.preorder && row.due_by > Date.now() + 14 * 864e5);
  await owner.put(`/api/admin/orders/${oid}/status`, { status: 'cancelled' }); assert.equal(stock(), 0, 'no stock appears from nowhere'); assert.equal(stock('citrus-medina'), had, 'the stocked one goes back');
  on();
  try {
    await add(id); const k = await buy(c, 'card_hosted'); assert.equal(k.status, 200); const a = k.json.pay.fields.amount, kid = k.json.order_id;
    const b = { merchant_id: '121XXXX', order_id: kid, payment_id: 'P', payhere_amount: a, payhere_currency: 'LKR', status_code: '2', md5sig: PH.md5('121XXXX' + kid + a + 'LKR2' + PH.md5('s')) };
    assert.equal((await fetch(H.getBase() + '/api/store/payhere/notify', { method: 'POST', body: new URLSearchParams(b) })).status, 200);
    await add(id); await buy(c, 'card_hosted'); PH.expireUnpaid(Date.now() + 2 * 3600000); assert.equal(stock(), 0, 'an unpaid one adds no stock');
  } finally { off(); }
  await owner.put('/api/admin/products/' + id, { price: 9100 }); assert.equal(db.get('SELECT preorder FROM products WHERE id=?', id).preorder, 1, 'other edits keep it');
});
