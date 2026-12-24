'use strict';
process.env.ADMIN_PATH = 'quiet-door-test1';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');
before(() => H.start()); after(() => H.stop());
const who = { email: 'owner@example.com', password: 'Test-Password-123' };

test('strangers find no admin: page, files, API and even a correct password get 404', async () => {
  const c = new H.Client({ 'x-admin-csrf': '1' });
  for (const u of ['/admin', '/admin/', '/admin/index.html', '/admin-vendor/chart.min.js', '/api/admin/me', '/api/admin/orders']) assert.equal((await c.get(u)).status, 404, u);
  assert.equal((await c.post('/api/admin/login', who)).status, 404);
  assert.equal((await new H.Client({ cookie: 'pa_door=guess' }).get('/api/admin/me')).status, 404);
  assert.ok(!(await c.get('/')).text.includes('quiet-door'), 'the shop page must not give the address away');
});
test('the private address opens the dashboard, and still needs the password', async () => {
  const c = new H.Client({ 'x-admin-csrf': '1' });
  const page = await c.get('/quiet-door-test1/');
  assert.equal(page.status, 200); assert.match(page.text, /admin\.css/);
  for (const u of ['/quiet-door-test1/core.js', '/admin-vendor/chart.min.js']) assert.equal((await c.get(u)).status, 200, u);
  assert.equal((await c.get('/api/admin/orders')).status, 401);
  assert.equal((await c.post('/api/admin/login', { ...who, password: 'wrong' })).status, 401);
  assert.equal((await c.post('/api/admin/login', who)).status, 200);
  assert.equal((await c.get('/api/admin/orders')).status, 200);
});
