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
