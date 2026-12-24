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

test('pages on the old address go to the shop domain, shop and admin alike', async () => {
  for (const p of ['/', '/product/9-pm?utm_source=wa', '/admin/', '/share/9-pm.jpg'])
    assert.deepEqual(await ask('old.onrender.com', p), { status: 302, to: 'https://shop.example' + p });
  assert.ok((await ask('old.onrender.com', '//evil.example/x')).to.startsWith('https://shop.example/'), 'never leaves the shop domain');
});
test('health check, API and the real domain are not redirected', async () => {
  assert.equal((await ask('old.onrender.com', '/healthz')).status, 200);
  assert.notEqual((await ask('old.onrender.com', '/api/store/products')).status, 302);
  assert.notEqual((await ask('old.onrender.com', '/payhere/notify', 'POST')).status, 302);
  assert.equal((await ask('shop.example', '/admin/')).status, 200);
  assert.equal((await ask('shop.example', '/')).status, 200);
});
