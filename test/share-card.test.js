'use strict';
const { test, before, after } = require('node:test'); const assert = require('node:assert/strict');
const H = require('./helpers'); let base;
before(async () => { base = await H.start(); H.db.run('UPDATE products SET image_url=?, images=? WHERE id=?', '/brand/products/creed-aventus-1-cut.webp', '["/brand/products/creed-aventus-1-cut.webp"]', 'citrus-medina'); }); after(() => H.stop());
test('a shared product link shows a square picture with the logo bottom left', async () => {
  const sharp = require('sharp');
  const html = await (await fetch(base + '/product/citrus-medina')).text();
  const og = html.match(/property="og:image" content="([^"]+)"/)[1]; assert.match(og, /\/share\/card\/citrus-medina\.jpg\?v=/);
  assert.equal((html.match(/share\/card/g) || []).length, 2, 'only the two chat tags use it'); const read = async (u) => { const r = await fetch(base + u); assert.equal(r.status, 200); return Buffer.from(await r.arrayBuffer()); };
  const card = await read('/share/card/citrus-medina.jpg'), m = await sharp(card).metadata(); assert.deepEqual([m.width, m.height, m.format], [1000, 1000, 'jpeg']);
  const box = (b) => sharp(b).extract({ left: 44, top: 844, width: 112, height: 112 }).toBuffer().then((x) => sharp(x).stats()).then((s) => s.channels[0].stdev);
  assert.ok(await box(card) > 20, 'logo is there'); assert.ok(await box(await read('/share/citrus-medina.jpg')) < 10, 'plain photo stays plain for mails');
  assert.ok(card.length < 300000); assert.equal((await fetch(base + '/share/card/none.jpg')).status, 200);
});
