const test = require('node:test'), assert = require('node:assert');
const H = require('./helpers'); let base;
test.before(async () => { base = await H.start(); }); test.after(H.stop);
test('Google can fetch square site icons', async () => {
  const sharp = require('sharp');
  const ico = await fetch(base + '/favicon.ico'); assert.equal(ico.status, 200); assert.match(ico.headers.get('content-type'), /image/);
  for (const u of ['/brand/icon-dusk.png', '/brand/mark-dusk.svg', '/brand/app-icon-dusk.png']) {
    const r = await fetch(base + u); assert.equal(r.status, 200);
    const m = await sharp(Buffer.from(await r.arrayBuffer())).metadata(); assert.equal(m.width, m.height, u);
  }
});
