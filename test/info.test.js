'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const H = require('./helpers');
before(() => H.start()); after(() => H.stop());
test('every footer link opens, and the information pages state the shop\'s real prices', async () => {
  const c = new H.Client(), js = fs.readFileSync(path.join(__dirname, '../public/store/store.js'), 'utf8');
  const links = [...js.matchAll(/li\('(\/[^']*)'/g)].map((m) => m[1]); assert.ok(links.length > 10);
  for (const l of links) assert.equal((await c.get(l)).status, 200, l);
  const { FREE_DELIVERY_OVER: o, DELIVERY_FEE: f } = require('../server/services/commerce'), d = (await c.get('/delivery-info')).text;
  assert.ok(d.includes(`LKR ${o.toLocaleString('en-US')}`) && d.includes(`LKR ${f}`));
  assert.match((await c.get('/contact-us')).text, /<a href="mailto:orders@ceylondusk\.lk">/);
  for (const p of ['about-us', 'contact-us', 'delivery-info', 'faq', 'privacy-policy']) { const h = (await c.get('/' + p)).text; assert.match(h, /<h1>/); assert.doesNotMatch(h.split('<main>')[1].split('</main>')[0], /\{\w+\}|\*\*|\]\(/); assert.ok((await c.get('/sitemap.xml')).text.includes('/' + p + '<')); }
});
