'use strict';
Object.assign(process.env, { RENDER_EXTERNAL_URL: 'https://old.onrender.com', STORE_ORIGIN: 'https://shop.example' });
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const H = require('./helpers');
let port;
before(async () => { port = new URL(await H.start()).port; });
after(() => H.stop());
const ask = (host, path, method = 'GET') => new Promise((ok, no) => http.request({ port, path, method, headers: { host } }, (r) => { r.resume(); ok({ status: r.statusCode, to: r.headers.location }); }).on('error', no).end());

test('the old Render address is closed for shop, admin, files and API', async () => {
  for (const [p, m] of [['/'], ['/product/9-pm'], ['/admin/'], ['/share/9-pm.jpg'], ['/brand/logo.png'], ['/api/store/products'], ['/api/admin/login', 'POST']])
    assert.equal((await ask('old.onrender.com', p, m)).status, 404, p);
  assert.equal((await ask('old.onrender.com', '/healthz')).status, 200);
});
test('the shop domain works, and so does the health check from any host', async () => {
  for (const p of ['/', '/admin/', '/api/store/products', '/healthz']) assert.equal((await ask('shop.example', p)).status, 200, p);
  assert.equal((await ask('10.0.0.1', '/healthz')).status, 200);
});
test('pictures saved with the old address are repaired, and never saved that way again', async () => {
  const db = H.db, commerce = require('../server/services/commerce');
  const old = ['https://old.onrender.com/brand/products/afnan-9pm-1.webp', 'https://cdn.example.com/a.jpg'], good = ['/brand/products/afnan-9pm-1.webp', 'https://cdn.example.com/a.jpg'];
  const { id } = db.get('SELECT id FROM products LIMIT 1');
  db.run('UPDATE products SET images=?, image_url=? WHERE id=?', JSON.stringify(old), old[0], id);
  commerce.fixPictureLinks();
  assert.deepEqual({ ...db.get('SELECT images, image_url FROM products WHERE id=?', id) }, { images: JSON.stringify(good), image_url: good[0] });
  const file = await ask('shop.example', good[0].replace('-1.', '-1-cut.')); assert.equal(file.status, 200);
  const owner = await H.admin();
  assert.equal((await owner.put('/api/admin/products/' + id, { images: [...old, 'https://shop.example/brand/products/afnan-9pm-2.webp'] })).status, 200);
  assert.deepEqual(JSON.parse(db.get('SELECT images FROM products WHERE id=?', id).images), [...good, '/brand/products/afnan-9pm-2.webp']);
  assert.equal((await owner.put('/api/admin/products/' + id, { images: ['/brand/../../etc/passwd'] })).status, 400);
});
