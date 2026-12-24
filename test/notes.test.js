'use strict';
const { test } = require('node:test'); const assert = require('node:assert/strict'); const fs = require('fs'), path = require('path');
const pub = path.join(__dirname, '..', 'public');
test('every note in the catalogue has its own picture, and every picture named exists', () => {
  const V = require('../server/services/productView'), ctx = { pic: V.notePic, all: V.NOTE_PICS.map((x) => x[0]) };
  for (const k of [...ctx.all, 'other']) assert.ok(fs.existsSync(path.join(pub, 'brand', 'notes', k + '.webp')), k);
  const used = ['Bergamot', 'Lavandin', 'Cinnamon', 'Apple', 'Lily of the Valley', 'Orange Blossom', 'Patchouli', 'Amber', 'Vanilla', 'Tonka Bean', ...require('../server/content/products.json').flatMap((p) => [...p.top, ...p.heart, ...p.base])];
  for (const n of used) assert.ok(!ctx.pic(n).includes('/other.'), n);
  const is = (n, k) => assert.equal(ctx.pic(n), `/brand/notes/${k}.webp`, n);
  is('Pineapple', 'pineapple'); is('Ambergris', 'ambergris'); is('Pink Pepper', 'pink-pepper'); is('Orange', 'orange'); is('Rosemary', 'sage'); is('Rosewood', 'cedar'); is('Rose', 'rose'); is('Oud', 'oud'); is('Juniper Berries', 'juniper'); is('Zzz', 'other'); is('Peppermint', 'mint'); is('Black Pepper', 'black-pepper'); is('Blood Mandarin', 'mandarin');
});

test('the perfume page arrives complete: photo, price, button and notes are in the first HTML, safely escaped', () => {
  const p = { id: 'x', name: 'A <b>', brand: 'B&C', category: 'Men', family: 'Woody', size_ml: 50, price: 9000, currency: 'LKR', stock: 3, low: true, in_stock: true, description: '<script>1</script>', images: ['/a.webp', '/b.webp'], notes: { top: ['Lemon'], heart: [], base: ['Oud'] } };
  const { view } = require('../server/services/productView'), h = view(p, '10 to 15 days');
  for (const x of ['src="/a.webp"', 'LKR 9,000', 'Add to bag', 'Only 3 left', '/brand/notes/oud.webp']) assert.ok(h.includes(x), x);
  assert.ok(!h.includes('<script>') && !h.includes('A <b>')); assert.match(view({ ...p, in_stock: false }, ''), /Notify me/); assert.match(view({ ...p, preorder: true }, '10 to 15 days'), /Delivery takes 10 to 15 days[\s\S]*Pre-order now/);
});
