const test = require('node:test'), assert = require('node:assert');
const U = require('../server/services/util');
const run = (on, header, ip = '10.0.0.1') => { const req = { get: (h) => (h === 'cf-connecting-ip' ? header : '') }; Object.defineProperty(req, 'ip', { get: () => ip, configurable: true }); U.visitorIp(on)(req, {}, () => {}); return req.ip; };
test('each visitor is counted by their own address on Render, and the header is ignored elsewhere', () => {
  assert.equal(run(true, '203.0.113.7'), '203.0.113.7'); assert.equal(run(true, '2001:db8::1'), '2001:db8::1');
  assert.equal(run(true, 'nonsense'), '10.0.0.1'); assert.equal(run(false, '203.0.113.7'), '10.0.0.1');
});
test('20 people buying the last 5 bottles together: 5 orders, stock never below zero', async () => {
  process.env.ORDER_RATE_MAX = '1000'; const H = require('./helpers'); await H.start();
  H.db.run("UPDATE products SET stock=5 WHERE id='noor-al-layl'"); const cs = [];
  for (let i = 0; i < 20; i++) { const c = new H.Client(); await c.consent({ analytics: true }); await c.post('/api/store/cart/items', { product_id: 'noor-al-layl', qty: 1 }); cs.push(c); }
  const r = await Promise.all(cs.map((c, i) => c.post('/api/store/checkout/complete', { name: 'T B', email: `b${i}@example.com`, phone: '+9477000' + (1000 + i), address: { line1: 'a', city: 'Colombo' }, payment_method: 'cod', consents: {} })));
  assert.equal(r.filter((x) => x.status === 200).length, 5); assert.equal(H.db.get("SELECT stock FROM products WHERE id='noor-al-layl'").stock, 0); await H.stop();
});
