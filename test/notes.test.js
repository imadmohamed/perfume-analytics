'use strict';
const { test } = require('node:test'); const assert = require('node:assert/strict'); const fs = require('fs'), path = require('path'), vm = require('vm');
const pub = path.join(__dirname, '..', 'public');
test('every note in the catalogue has its own picture, and every picture named exists', () => {
  const ctx = {}; vm.runInNewContext(fs.readFileSync(path.join(pub, 'store', 'notes.js'), 'utf8') + ';this.pic=notePic;this.all=NOTE_PICS.map((x)=>x[0])', ctx);
  for (const k of [...ctx.all, 'other']) assert.ok(fs.existsSync(path.join(pub, 'brand', 'notes', k + '.webp')), k);
  const used = ['Bergamot', 'Lavandin', 'Cinnamon', 'Apple', 'Lily of the Valley', 'Orange Blossom', 'Patchouli', 'Amber', 'Vanilla', 'Tonka Bean', ...require('../server/content/products.json').flatMap((p) => [...p.top, ...p.heart, ...p.base])];
  for (const n of used) assert.ok(!ctx.pic(n).includes('/other.'), n);
  const is = (n, k) => assert.equal(ctx.pic(n), `/brand/notes/${k}.webp`, n);
  is('Pineapple', 'pineapple'); is('Ambergris', 'ambergris'); is('Pink Pepper', 'pink-pepper'); is('Orange', 'orange'); is('Rosemary', 'sage'); is('Rosewood', 'cedar'); is('Rose', 'rose'); is('Oud', 'oud'); is('Juniper Berries', 'juniper'); is('Zzz', 'other');
});
