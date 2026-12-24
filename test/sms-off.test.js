'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');
before(() => H.start()); after(() => H.stop());
test('with customer SMS off (the default) an order sends email only, at every step', async () => {
  const S = require('../server/services/settings'); assert.equal(S.DEFAULTS.customer_sms.enabled, false); S.set('customer_sms', { enabled: false });
  const c = new H.Client(), owner = await H.admin(); await c.post('/api/store/cart/items', { product_id: 'citrus-medina', qty: 1 });
  const o = await c.post('/api/store/checkout/complete', { name: 'N P', email: 'n@example.com', phone: '0771234567', address: { line1: '1 Rd', city: 'Colombo' }, payment_method: 'cod', consents: {} }); assert.equal(o.status, 200, o.text);
  await owner.put(`/api/admin/orders/${o.json.order_id}/status`, { status: 'packed' });
  const n = (ch) => H.db.get('SELECT COUNT(*) n FROM outbox WHERE channel=?', ch).n; assert.equal(n('sms'), 0); assert.equal(n('email'), 2);
  assert.equal((await owner.get('/api/admin/sms/account')).json.off, true); assert.equal((await owner.put('/api/admin/settings/customer_sms', { enabled: true })).json.enabled, true);
});
