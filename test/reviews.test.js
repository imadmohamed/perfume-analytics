'use strict';
process.env.STORE_ORIGIN = 'https://shop.example';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');
const cfg = require('../server/config'), automation = require('../server/services/automation'), nodemailer = require('nodemailer');
const sent = [], real = nodemailer.createTransport;
before(async () => { await H.start(); Object.assign(cfg, { SMTP_HOST: 'mail.example', SMTP_USER: 'orders@shop.example', SMTP_PASS: 'x' }); nodemailer.createTransport = () => ({ sendMail: async (m) => { sent.push(m); return { messageId: 'm' }; } }); });
after(() => { nodemailer.createTransport = real; return H.stop(); });
async function buy(email = 'buyer@example.com') {
  const c = new H.Client(); await c.post('/api/store/cart/items', { product_id: 'citrus-medina', qty: 1 });
  const o = await c.post('/api/store/checkout/complete', { name: 'Nimali Perera', email, phone: '0771234567', address: { line1: '12 Galle Road', city: 'Colombo', country: 'Sri Lanka' }, payment_method: 'cod', consents: {} });
  assert.equal(o.status, 200, o.text); await new Promise((r) => setTimeout(r, 50)); await automation.processOutbox(20); return o.json.order_id;
}
const link = (m) => new URL(m.html.match(/https:\/\/shop\.example\/feedback\?t=[^"]+/)[0]).searchParams.get('t');

test('every status change emails the buyer once; only the delivered email asks for feedback', async () => {
  sent.length = 0; const id = await buy(), owner = await H.admin(), set = (s) => owner.put(`/api/admin/orders/${id}/status`, { status: s });
  for (const s of ['packed', 'shipped', 'out_for_delivery', 'delivered']) assert.equal((await set(s)).status, 200, s);
  await set('shipped'); await set('delivered');
  assert.deepEqual(sent.map((m) => m.subject), [`Your Ceylon Dusk order ${id} is confirmed`, `Your order ${id} is packed`, `Your order ${id} is on its way`, `Your order ${id} is out for delivery`, 'Your order has arrived. How was it?']);
  assert.deepEqual(sent.map((m) => /feedback\?t=/.test(m.html)), [false, false, false, false, true]);
  assert.match(sent[3].html, /Please keep LKR/); assert.doesNotMatch(sent[4].html, /Please keep/); assert.match(sent[4].text, /feedback\?t=/);
  for (const m of sent) { assert.equal(m.to, 'buyer@example.com'); assert.ok(!/undefined|null|\{n\}|\{\{/.test(m.html + m.text + m.subject)); }
});
test('cancelling emails the buyer without a progress bar or a request for cash', async () => {
  const id = await buy('c@example.com'); sent.length = 0; const owner = await H.admin();
  await owner.put(`/api/admin/orders/${id}/status`, { status: 'cancelled' });
  assert.equal(sent.length, 1); assert.match(sent[0].subject, /cancelled/); assert.doesNotMatch(sent[0].html, /Step \d|Please keep/);
});
test('feedback: buyer only, after delivery, once; hidden until accepted; removable; safe', async () => {
  sent.length = 0; const id = await buy('f@example.com'), owner = await H.admin(), c = new H.Client();
  const order = () => H.db.get('SELECT * FROM orders WHERE public_id=?', id), early = require('../server/services/reviews').token(order());
  const send = (t, r) => c.post('/api/store/feedback', { t, name: 'Nimali', reviews: [{ product_id: 'citrus-medina', rating: 5, text: '<script>alert(1)</script> Lovely', ...r }] });
  assert.equal((await send(early)).status, 409, 'not before delivery');
  await owner.put(`/api/admin/orders/${id}/status`, { status: 'delivered' }); const t = link(sent.at(-1));
  assert.equal((await c.get('/feedback?t=' + t)).status, 200);
  assert.equal((await c.get('/api/store/feedback?t=' + t)).json.items[0].name, 'Citrus Medina');
  for (const bad of ['', 'x.y', t.slice(0, -2) + 'aa', require('../server/crypto').sign({ oid: id })]) assert.equal((await send(bad)).status, 403);
  for (const r of [{ rating: 0 }, { rating: 6 }, { rating: '5' }, { product_id: 'other' }]) assert.equal((await send(t, r)).status, 400);
  assert.equal((await send(t)).status, 200); assert.equal((await send(t, { rating: 1 })).status, 409, 'one per product per order');
  const shop = async () => (await c.get('/api/store/products/citrus-medina')).json.reviews, home = async () => (await c.get('/api/store/reviews/latest')).json.reviews;
  assert.equal((await shop()).count, 0); assert.equal((await home()).length, 0);
  assert.notEqual((await c.get('/api/admin/reviews')).status, 200);
  const l = (await owner.get('/api/admin/reviews?status=pending')).json; assert.equal(l.counts.pending, 1); assert.equal(l.rows[0].order_id, id);
  const decide = (s) => owner.put('/api/admin/reviews/' + l.rows[0].id, { status: s });
  assert.equal((await decide('approved')).status, 200);
  const s = await shop(); assert.equal(s.count, 1); assert.equal(s.average, 5); assert.deepEqual(Object.keys(s.list[0]).sort(), ['date', 'name', 'photos', 'rating', 'text'], 'no order number, email or id in public'); assert.equal((await home()).length, 1);
  assert.equal((await decide('rejected')).status, 200); assert.equal((await shop()).count, 0); assert.equal((await decide('x')).status, 400);
});
test('feedback pictures: cleaned, private until accepted, and staff can hide, remove one picture or delete everything', async () => {
  const sharp = require('sharp'), fs = require('fs'), path = require('path'), R = require('../server/services/reviews');
  sent.length = 0; const id = await buy('p@example.com'), owner = await H.admin(), c = new H.Client(); await owner.put(`/api/admin/orders/${id}/status`, { status: 'delivered' }); const t = link(sent.at(-1));
  const up = async (body, tok = t, product = 'citrus-medina') => { const r = await fetch(`${H.getBase()}/api/store/feedback/photo?t=${encodeURIComponent(tok)}&product=${product}`, { method: 'POST', headers: { 'content-type': 'image/jpeg' }, body }); return { status: r.status, json: await r.json() }; };
  const jpg = await sharp({ create: { width: 2400, height: 1200, channels: 3, background: '#c33' } }).withExif({ IFD0: { Copyright: 'SECRETPLACE' } }).jpeg().toBuffer(); assert.ok(jpg.includes('SECRETPLACE'));
  assert.equal((await up(jpg, 'x.y')).status, 403); assert.equal((await up(jpg, t, 'other')).status, 400); assert.equal((await up(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).status, 400); assert.equal((await up(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(200)]))).status, 400);
  const names = []; for (let i = 0; i < 4; i++) names.push((await up(jpg)).json.name);
  const file = path.join(H.dir, 'review-photos', names[0] + '.webp'), m = await sharp(file).metadata(); assert.equal(m.width, 1400); assert.ok(!fs.readFileSync(file).includes('SECRETPLACE'), 'hidden data is gone');
  assert.equal((await c.post('/api/store/feedback', { t, name: 'P', reviews: [{ product_id: 'citrus-medina', rating: 4, text: 'With pictures', photos: ['../../etc/passwd', ...names] }] })).status, 200);
  const row = (await owner.get('/api/admin/reviews')).json.rows.find((x) => x.order_id === id); assert.deepEqual(row.photos, names.slice(0, 3), 'at most three');
  const see = (n) => c.get(`/review-photo/${n}.webp`); assert.equal((await see(names[0])).status, 404, 'private while waiting'); assert.equal((await c.get('/api/admin/reviews/photo/' + names[0])).status, 401); assert.equal((await owner.get('/api/admin/reviews/photo/' + names[0])).status, 200);
  const set = (s) => owner.put('/api/admin/reviews/' + row.id, { status: s }), shop = async () => (await c.get('/api/store/products/citrus-medina')).json.reviews.list.find((x) => x.text === 'With pictures');
  await set('approved'); assert.deepEqual((await shop()).photos, names.slice(0, 3).map((n) => `/review-photo/${n}.webp`)); assert.equal((await see(names[0])).status, 200); assert.equal((await see(names[3])).status, 404);
  await set('rejected'); assert.equal((await see(names[0])).status, 404, 'hidden again'); await set('approved');
  assert.equal((await owner.del(`/api/admin/reviews/${row.id}/photo/${names[1]}`)).status, 200); assert.equal((await shop()).photos.length, 2);
  assert.equal((await owner.del(`/api/admin/reviews/${row.id}/photo/${names[3]}`)).status, 404);
  assert.notEqual((await c.del('/api/admin/reviews/' + row.id)).status, 200); assert.equal((await owner.del('/api/admin/reviews/' + row.id)).status, 200); assert.equal(await shop(), undefined); assert.ok(!fs.existsSync(file)); assert.equal((await owner.del('/api/admin/reviews/' + row.id)).status, 404);
  assert.equal(R.cleanPhotos(Date.now() + 2 * 86400000), 1, 'a picture that was never sent is cleaned up'); assert.equal(fs.readdirSync(path.join(H.dir, 'review-photos')).length, 0);
});
test('deleting a customer deletes their feedback', async () => {
  const cid = H.db.get('SELECT customer_id c FROM reviews LIMIT 1').c;
  const privacy = require('../server/services/privacy'); const fn = privacy.eraseCustomer || privacy.erase || privacy.deleteCustomer; fn(cid, 'test');
  assert.equal(H.db.get('SELECT COUNT(*) n FROM reviews WHERE customer_id=?', cid).n, 0);
});
