'use strict';
process.env.STORE_ORIGIN = 'https://shop.example';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');
const cfg = require('../server/config'), nodemailer = require('nodemailer'), SA = require('../server/services/stockAlert');
const sent = [], real = nodemailer.createTransport; let down = false;
before(async () => { await H.start(); Object.assign(cfg, { SMTP_HOST: 'mail.example', SMTP_USER: 'orders@shop.example', SMTP_PASS: 'x' }); nodemailer.createTransport = () => ({ sendMail: async (m) => { if (down) throw new Error('mail server busy'); sent.push(m); return { messageId: 'm' }; } }); H.db.run('UPDATE products SET stock=20'); });
after(() => { nodemailer.createTransport = real; return H.stop(); });
const stock = (n, id = 'citrus-medina') => H.db.run('UPDATE products SET stock=? WHERE id=?', n, id);
const run = async () => { SA.check(); await SA.send(); };

test('the owners get one email each when a perfume falls to 1, and again only after a restock', async () => {
  const owner = await H.admin();
  assert.equal((await owner.put('/api/admin/settings/stock_alert', { emails: ['a@example.com', 'nonsense'] })).status, 400);
  assert.equal((await owner.put('/api/admin/settings/stock_alert', { emails: ['A@example.com', 'b@example.com', 'c@example.com', 'a@example.com'] })).status, 200);
  stock(2); await run(); assert.equal(sent.length, 0);
  const c = new H.Client(); await c.post('/api/store/cart/items', { product_id: 'citrus-medina', qty: 1 });
  assert.equal((await c.post('/api/store/checkout/complete', { name: 'N P', email: 'buyer@example.com', phone: '0771234567', address: { line1: '1 Rd', city: 'Colombo' }, payment_method: 'cod', consents: {} })).status, 200);
  await new Promise((r) => setTimeout(r, 50)); sent.length = 0;
  await run(); assert.deepEqual(sent.map((m) => m.to).sort(), ['a@example.com', 'b@example.com', 'c@example.com']);
  assert.match(sent[0].subject, /^Boss, .*only 1 left in stock\. Please restock$/); assert.match(sent[0].html, /Citrus Medina/); assert.match(sent[0].text, /^Hi Boss,/); assert.doesNotMatch(sent[0].html + sent[0].text, /\{\{|\/admin|undefined/);
  await run(); stock(0); await run(); assert.equal(sent.length, 3);
  stock(5); await run(); stock(0); down = true; await run(); assert.equal(sent.length, 3); down = false; await run(); assert.equal(sent.length, 6); assert.match(sent[5].subject, /^Boss, .*sold out/);
  assert.equal((await owner.get('/api/admin/stock-alert')).json.recent.length, 6);
});
test('pre-order and hidden perfumes never ring', async () => {
  sent.length = 0; const ids = H.db.all("SELECT id FROM products WHERE id<>'citrus-medina' LIMIT 2").map((p) => p.id);
  H.db.run('UPDATE products SET preorder=1, stock=0 WHERE id=?', ids[0]); H.db.run('UPDATE products SET active=0, stock=1 WHERE id=?', ids[1]);
  await run(); assert.equal(sent.length, 0);
});
test('the shop says low stock with the number from 3 down, not above', async () => {
  const c = new H.Client(), page = async () => (await c.get('/product/citrus-medina')).text;
  stock(4); assert.doesNotMatch(await page(), /Low stock|Only 4/); stock(3); assert.match(await page(), /Low stock · only 3 left/);
  assert.match((await c.get('/')).text, /Only 3 left/); assert.doesNotMatch(JSON.stringify((await c.get('/api/store/products')).json), /example\.com/);
});
