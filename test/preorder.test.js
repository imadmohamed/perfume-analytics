'use strict';
const { test, before, after } = require('node:test'); const assert = require('node:assert/strict');
const H = require('./helpers'); const { Client, db } = H;
const cfg = require('../server/config'), PH = require('../server/services/payhere');
before(H.start); after(H.stop);
const on = () => Object.assign(cfg, { PAYHERE_MERCHANT_ID: '121XXXX', PAYHERE_MERCHANT_SECRET: 's' }), off = () => Object.assign(cfg, { PAYHERE_MERCHANT_ID: '', PAYHERE_MERCHANT_SECRET: '' });
const buy = (c, pm) => c.post('/api/store/checkout/complete', { name: 'Pre Buyer', email: 'pre@example.com', phone: '0771112222', address: { line1: '1 Rd', city: 'Colombo' }, payment_method: pm });

test('pre-order: own page, card only, no stock used, never mixed, 10 to 15 days told everywhere', async () => {
  const owner = await H.admin(), c = new Client(), add = (id, qty = 1) => c.post('/api/store/cart/items', { product_id: id, qty });
  const L = require('../server/services/commerce').addListed, has = () => db.get("SELECT price FROM products WHERE id='oud-wood'"); assert.equal(has().price, 96700); assert.match((await c.get('/preorder')).text, /data-pid="oud-wood"/);
  await owner.put('/api/admin/products/oud-wood', { price: 95000 }); L(); assert.equal(has().price, 95000, 'edits stay'); for (const p of require('../server/content/products.json')) await owner.del('/api/admin/products/' + p.id); L(); assert.equal(has(), undefined, 'deleted stays deleted');
  assert.match((await c.get('/preorder')).text, /coming soon[\s\S]*/); assert.match((await c.get('/preorder')).text, /noindex/);
  const id = (await owner.post('/api/admin/products', { name: 'Far Away Oud', brand: 'X', price: 9000, stock: 0, preorder: true })).json.id;
  const ids = async (q) => (await c.get('/api/store/products' + q)).json.products.map((p) => p.id);
  assert.ok((await ids('')).includes(id)); assert.match((await c.get('/')).text, /Far Away Oud/); assert.deepEqual(await ids('?preorder=1'), [id]); assert.ok((await ids('?q=far')).includes(id));
  const page = (await c.get('/preorder')).text; assert.match(page, /10 to 15 days/); assert.match(page, /Far Away Oud/); assert.match(page, /Pre-orders open soon/); assert.ok(!page.includes('noindex')); assert.match((await c.get('/sitemap.xml')).text, /\/preorder</);
  assert.equal((await add(id)).status, 409, 'closed until card payment works');
  on();
  try {
    assert.match((await c.get('/product/' + id)).text, /schema\.org\/PreOrder/);
    assert.equal((await add('citrus-medina')).status, 200); assert.equal((await add(id)).status, 409, 'not mixed');
    await c.del('/api/store/cart/items/citrus-medina'); assert.equal((await add(id, 2)).status, 200); assert.equal((await add('citrus-medina')).status, 409); assert.equal((await add(id, 9)).status, 409);
    const s = (await c.post('/api/store/checkout/start')).json; assert.equal(s.cart.preorder, true);
    const cod = await buy(c, 'cod'); assert.equal(cod.status, 400); assert.match(cod.json.error, /card only/);
    const o = await buy(c, 'card_hosted'); assert.equal(o.status, 200, o.text); const oid = o.json.order_id, a = o.json.pay.fields.amount, stock = () => db.get('SELECT stock FROM products WHERE id=?', id).stock;
    assert.equal(stock(), 0);
    const b = { merchant_id: '121XXXX', order_id: oid, payment_id: 'P', payhere_amount: a, payhere_currency: 'LKR', status_code: '2', md5sig: PH.md5('121XXXX' + oid + a + 'LKR2' + PH.md5('s')) };
    assert.equal((await fetch(H.getBase() + '/api/store/payhere/notify', { method: 'POST', body: new URLSearchParams(b) })).status, 200);
    const m = db.all('SELECT channel, body FROM outbox WHERE ref=?', 'order:' + oid); assert.equal(m.length, 2); for (const x of m) assert.match(x.body, /10 to 15 days/);
    assert.ok(m.find((x) => x.channel === 'sms').body.length <= 160, 'one SMS');
    assert.match(require('../server/services/orderMail').html(db.get('SELECT * FROM orders WHERE public_id=?', oid)), /Delivery takes <b>10 to 15 days/);
    assert.equal((await c.get(`/api/store/orders/${oid}?t=${encodeURIComponent(o.json.token)}`)).json.preorder_time, '10 to 15 days');
    const row = (await owner.get('/api/admin/orders')).json.rows.find((x) => x.order_id === oid); assert.ok(row.preorder && row.due_by > Date.now() + 14 * 864e5);
    await owner.put(`/api/admin/orders/${oid}/status`, { status: 'cancelled' }); assert.equal(stock(), 0, 'a cancelled pre-order adds no stock');
    await add(id); await buy(c, 'card_hosted'); PH.expireUnpaid(Date.now() + 2 * 3600000); assert.equal(stock(), 0, 'an unpaid one neither');
    await owner.put('/api/admin/products/' + id, { price: 9100 }); assert.equal(db.get('SELECT preorder FROM products WHERE id=?', id).preorder, 1, 'other edits keep it');
  } finally { off(); }
});
