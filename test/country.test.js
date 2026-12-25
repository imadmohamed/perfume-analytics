const test = require('node:test'), assert = require('node:assert');
const H = require('./helpers'); let base;
test.before(async () => { base = await H.start(); }); test.after(H.stop);
test('checkout does not ask for a country and every order is for Sri Lanka', async () => {
  assert.doesNotMatch(await (await fetch(base + '/checkout')).text(), /id="country"|#country/);
  const C = require('../server/crypto');
  for (const country of [undefined, 'United Arab Emirates']) {
    const c = new H.Client(); await c.consent({}); await c.post('/api/store/cart/items', { product_id: 'yara', qty: 1 });
    const r = await c.post('/api/store/checkout/complete', { name: 'A B', email: `x${country ? 1 : 0}@example.com`, phone: '0771234567', address: { line1: '1 Galle Road', city: 'Galle', country }, payment_method: 'cod', consents: {} }); assert.equal(r.status, 200);
    assert.equal(JSON.parse(C.decrypt(H.db.get('SELECT ship_addr_enc a FROM orders ORDER BY created_at DESC, rowid DESC').a)).country, 'Sri Lanka');
  }
});
test('the district is picked from all 25, and the server takes nothing else', async () => {
  const D = require('../server/services/commerce').DISTRICTS, h = await (await fetch(base + '/checkout')).text();
  const shown = [...h.split('id="district"')[1].split('</select>')[0].matchAll(/<option>([^<]+)</g)].map((m) => m[1]); assert.equal(new Set(D).size, 25); assert.deepEqual(shown, D);
  const c = new H.Client(); await c.consent({}); await c.post('/api/store/cart/items', { product_id: 'yara', qty: 1 });
  const go = (city) => c.post('/api/store/checkout/complete', { name: 'A B', email: 'd@example.com', phone: '0771234567', address: { line1: '1 Main Street, Kalmunai', city }, payment_method: 'cod', consents: {} });
  assert.equal((await go('Dubai')).status, 400); assert.equal((await go('Ampara')).status, 200);
});
