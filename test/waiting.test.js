'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const H = require('./helpers');
before(() => H.start()); after(() => H.stop());
test('phones get a waiting page and a worker that only steps in when the server is down', async () => {
  const c = new H.Client(), p = await c.get('/waiting'), w = await c.get('/sw.js'); assert.equal(p.status, 200); assert.equal(w.status, 200); assert.match(p.text, /noindex/); assert.ok(!/src="|href="\//.test(p.text), 'the page must need nothing from the server');
  const on = {}; vm.runInNewContext(w.text, { self: { addEventListener: (k, f) => { on[k] = f; } }, caches: { match: async () => new Response('WAIT') }, Response, Request, fetch: async (r) => { if (r.url === 'dead') throw new Error('x'); return new Response('SHOP', { status: +r.url }); } });
  const ask = async (url, x = {}) => { let out; on.fetch({ request: { mode: 'navigate', method: 'GET', url, ...x }, preloadResponse: Promise.resolve(undefined), respondWith: (r) => { out = r; } }); return out && (await (await out).text()); };
  assert.equal(await ask('200'), 'SHOP'); assert.equal(await ask('404'), 'SHOP'); assert.equal(await ask('502'), 'WAIT'); assert.equal(await ask('dead'), 'WAIT');
  assert.equal(await ask('502', { mode: 'cors' }), undefined); assert.equal(await ask('502', { method: 'POST' }), undefined);
});
