'use strict';
process.env.STORE_ORIGIN = 'https://shop.example';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');
const cfg = require('../server/config'), nodemailer = require('nodemailer'), OA = require('../server/services/orderAlert');
const sent = [], real = nodemailer.createTransport; let down = false;
before(async () => { await H.start(); Object.assign(cfg, { SMTP_HOST: 'mail.example', SMTP_USER: 'orders@shop.example', SMTP_PASS: 'x' }); nodemailer.createTransport = () => ({ sendMail: async (m) => { if (down) throw new Error('busy'); sent.push(m); return { messageId: 'm' }; } }); });
after(() => { nodemailer.createTransport = real; return H.stop(); });
const buy = async (name = 'Nimali <b>Perera') => { const c = new H.Client(); await c.post('/api/store/cart/items', { product_id: 'citrus-medina', qty: 1 }); const o = await c.post('/api/store/checkout/complete', { name, email: 'buyer@example.com', phone: '0771234567', address: { line1: '12 Galle Road', city: 'Kandy' }, payment_method: 'cod', consents: {} }); await new Promise((r) => setTimeout(r, 80)); return o; };
const mine = () => sent.filter((m) => m.to === 'boss@example.com');

test('every new order emails the owner once, and a mail problem never stops the order', async () => {
  const owner = await H.admin(); await buy(); assert.equal(mine().length, 0);
  assert.equal((await owner.put('/api/admin/settings/order_alert', { emails: ['oops'] })).status, 400);
  assert.equal((await owner.put('/api/admin/settings/order_alert', { emails: ['Boss@example.com'] })).status, 200);
  const o = await buy(); assert.equal(o.status, 200); assert.equal(mine().length, 1);
  const m = mine()[0]; assert.match(m.subject, /^New order: LKR .*1 x Citrus Medina/); assert.match(m.text, new RegExp(o.json.order_id)); assert.match(m.text, /Kandy/); assert.match(m.text, /Collect LKR/);
  assert.ok(m.html.includes('Nimali &lt;b&gt;Perera') && !m.html.includes('12 Galle Road') && !/\/admin|undefined/.test(m.html));
  OA.queue(H.db.get('SELECT * FROM orders WHERE public_id=?', o.json.order_id)); await OA.send(); assert.equal(mine().length, 1);
  down = true; assert.equal((await buy()).status, 200); assert.equal(mine().length, 1); down = false; await OA.send(); assert.equal(mine().length, 2);
});
