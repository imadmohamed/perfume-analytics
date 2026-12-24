'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');
before(() => H.start()); after(() => H.stop());
test('Delivered is the last step: the server refuses every later change', async () => {
  const c = new H.Client(), owner = await H.admin(); await c.post('/api/store/cart/items', { product_id: 'citrus-medina', qty: 1 });
  const id = (await c.post('/api/store/checkout/complete', { name: 'N P', email: 'n@example.com', phone: '0771234567', address: { line1: '1 Rd', city: 'Colombo' }, payment_method: 'cod', consents: {} })).json.order_id;
  const set = async (s) => (await owner.put(`/api/admin/orders/${id}/status`, { status: s })).status, stock = () => H.db.get("SELECT stock FROM products WHERE id='citrus-medina'").stock, now = () => H.db.get('SELECT status FROM orders WHERE public_id=?', id).status;
  assert.equal(await set('shipped'), 200); assert.equal(await set('packed'), 200); assert.equal(await set('delivered'), 200); const n = stock();
  for (const s of ['confirmed', 'packed', 'shipped', 'out_for_delivery', 'cancelled']) assert.equal(await set(s), 409, s);
  assert.equal(now(), 'delivered'); assert.equal(stock(), n);
  H.db.run('UPDATE orders SET final_at=NULL WHERE public_id=?', id); // delivered before the lock existed: can still be cancelled, nothing else
  assert.equal(await set('packed'), 409); assert.equal(await set('cancelled'), 200); assert.equal(stock(), n + 1);
});
