'use strict';
process.env.STORE_ORIGIN = 'https://shop.example';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');
const cfg = require('../server/config'), automation = require('../server/services/automation'), nodemailer = require('nodemailer');
let sent, opts, fail; const real = nodemailer.createTransport;
before(async () => { await H.start(); nodemailer.createTransport = (o) => { opts = o; return { sendMail: async (m) => { if (fail) throw new Error('Invalid login'); sent.push(m); return { messageId: 'm1' }; } }; }; });
after(() => { nodemailer.createTransport = real; return H.stop(); });
const buy = async (name, email) => {
  const c = new H.Client(); await c.consent({ analytics: true });
  await c.post('/api/store/cart/items', { product_id: 'citrus-medina', qty: 2 });
  const o = await c.post('/api/store/checkout/complete', { name, email, phone: '0771234567', address: { line1: '12 Galle Road <3', city: 'Colombo', country: 'Sri Lanka' }, payment_method: 'cod', consents: { email: false } });
  assert.equal(o.status, 200, o.text); await new Promise((r) => setTimeout(r, 60)); await automation.processOutbox(20); return o.json.order_id;
};

test('a new order emails the buyer from the shop mailbox with every detail, safely escaped', async () => {
  sent = []; Object.assign(cfg, { SMTP_HOST: 'mail.example', SMTP_PORT: 465, SMTP_USER: 'orders@shop.example', SMTP_PASS: 'secret', MAIL_FROM: 'Ceylon Dusk <orders@shop.example>' });
  const id = await buy('Nimali <b>Perera', 'buyer@example.com');
  assert.equal(sent.length, 1); const m = sent[0];
  assert.equal(m.to, 'buyer@example.com'); assert.match(m.from, /orders@shop\.example/); assert.equal(opts.secure, true); assert.equal(opts.auth.user, 'orders@shop.example');
  for (const t of [id, 'Citrus Medina', '2 &times;', 'Total', '12 Galle Road', 'Cash on delivery', '+94771234567', 'https://shop.example/brand/mail-logo-dusk.png', 'https://shop.example/share/citrus-medina.jpg']) assert.ok(m.html.includes(t), 'html has ' + t);
  assert.ok(m.text.includes(id) && m.text.includes('Citrus Medina'), 'plain text version too');
  assert.ok(!m.html.includes('<b>Perera') && m.html.includes('Galle Road &lt;3')); assert.ok(!/undefined|null|NaN/.test(m.html));
});
test('a failed email shows the reason in Orders, can be sent again once, and never blocks the order', async () => {
  sent = []; fail = true; const id = await buy('Kasun', 'k@example.com'); fail = false;
  const owner = await H.admin(); const get = async () => (await owner.get('/api/admin/orders')).json.rows.find((o) => o.order_id === id).mail[0];
  let m = await get(); assert.equal(m.status, 'failed'); assert.match(m.error, /Invalid login/);
  const again = () => owner.post(`/api/admin/orders/${id}/resend-mail`, { id: m.id });
  assert.equal((await again()).json.status, 'sent'); assert.equal(sent.length, 1); assert.equal((await again()).status, 409);
});
test('marketing emails never go out through the order mailbox', async () => {
  sent = []; const c = H.db.get('SELECT id FROM customers LIMIT 1');
  H.db.run("UPDATE customers SET consent_email=1 WHERE id=?", c.id);
  H.db.run("INSERT INTO outbox(ts,customer_id,channel,kind,subject,body,status,dedupe_key,scheduled_at) VALUES(1,?,'email','campaign','Sale','x','queued','t1',0)", c.id);
  await automation.processOutbox(20);
  assert.equal(sent.length, 0); assert.match(H.db.get("SELECT error FROM outbox WHERE dedupe_key='t1'").error, /does not send marketing/);
});
