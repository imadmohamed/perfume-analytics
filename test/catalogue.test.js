'use strict';
const { test, before, after } = require('node:test'); const assert = require('node:assert/strict'); const fs = require('fs'), path = require('path');
const H = require('./helpers'); let base; before(async () => { base = await H.start(); }); after(() => H.stop());
const list = require('../server/content/products.json');
test('every listed perfume is complete: ids and codes once, pictures exist, real price and size', async () => {
  for (const k of ['id', 'sku']) assert.equal(new Set(list.map((p) => p[k])).size, list.length, k);
  for (const p of list) { assert.ok(p.price > 5000 && p.size_ml >= 50 && p.description.length > 80 && p.top.length && p.heart.length && p.base.length, p.id); assert.ok(p.images.length >= (p.preorder ? 2 : 3), p.id); for (const f of p.images) assert.ok(fs.existsSync(path.join(__dirname, '..', 'public', f)), f); assert.equal((await fetch(base + '/product/' + p.id)).status, 200, p.id); }
  const shop = (await (await fetch(base + '/api/store/products')).json()).products; const k = shop.find((p) => p.id === 'khamrah'); assert.deepEqual([k.price, k.stock, k.preorder, k.in_stock], [15000, 5, false, true]);
});
test('a one-time price change runs once and never beats an admin edit', () => {
  const { repriceOnce } = require('../server/services/commerce'), price = () => H.db.get("SELECT price FROM products WHERE id='yara'").price, L = [{ id: 'yara', from: 12500, to: 12000 }];
  repriceOnce([{ id: 'yara', from: 999, to: 1 }]); assert.equal(price(), 12500); repriceOnce(L); assert.equal(price(), 12000);
  H.db.run("UPDATE products SET price=12500 WHERE id='yara'"); repriceOnce(L); assert.equal(price(), 12500);
});
