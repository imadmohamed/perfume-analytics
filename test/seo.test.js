const test = require('node:test'), assert = require('node:assert');
const H = require('./helpers'); let base;
test.before(async () => { base = await H.start(); }); test.after(H.stop);
const get = async (u) => { const r = await fetch(base + u); return { status: r.status, html: await r.text() }; };
const data = (html) => [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
test('brand and kind pages list the right perfumes with live prices', async () => {
  const { status, html } = await get('/brands/lattafa'); assert.equal(status, 200);
  assert.equal((html.match(/<h1/g) || []).length, 1); assert.match(html, /<h1>Lattafa perfumes in Sri Lanka<\/h1>/);
  const rows = H.db.all("SELECT id, price FROM products WHERE active=1 AND brand='Lattafa'"); assert.ok(rows.length > 1);
  for (const r of rows) { assert.ok(html.includes(`/product/${r.id}"`)); assert.ok(html.includes(r.price.toLocaleString('en-US'))); }
  assert.equal(data(html).find((x) => x['@type'] === 'ItemList').numberOfItems, rows.length);
  assert.equal((await get('/perfumes/men')).status, 200); assert.equal((await get('/brands/nobody')).status, 404);
  const map = (await get('/sitemap.xml')).html; assert.match(map, /\/brands\/lattafa</); assert.match(map, /\/perfumes\/women</);
});
test('the home page has one main heading and links to the lists', async () => {
  const { html } = await get('/'); assert.equal((html.match(/<h1/g) || []).length, 1); assert.match(html, /href="\/brands\/lattafa"/);
});
test('perfume page answers follow the stock and price', async () => {
  let h = (await get('/product/khamrah')).html; assert.match(h, /How much is Lattafa Khamrah in Sri Lanka\?/); assert.match(h, /costs LKR 15,000/); assert.match(h, /Yes\. It is in stock/);
  const p = data(h).find((x) => x['@type'] === 'Product'); assert.equal(p.offers.shippingDetails.shippingRate.value, 500); assert.ok(p.additionalProperty.length >= 3);
  H.db.run("UPDATE products SET stock=0 WHERE id='khamrah'"); h = (await get('/product/khamrah')).html; assert.match(h, /It is sold out now/); assert.doesNotMatch(h, /Yes\. It is in stock/);
  assert.match((await get('/product/oud-wood')).html, /No\. This is a pre-order perfume/);
});
test('the questions page is readable for search engines', async () => {
  const f = data((await get('/faq')).html).find((x) => x['@type'] === 'FAQPage'); assert.ok(f.mainEntity.length >= 8);
  for (const q of f.mainEntity) { assert.ok(q.name.endsWith('?')); assert.ok(q.acceptedAnswer.text.length > 5); assert.doesNotMatch(q.acceptedAnswer.text, /[<{]/); }
});
