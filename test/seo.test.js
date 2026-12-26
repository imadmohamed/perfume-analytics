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
  let h = (await get('/product/khamrah')).html; assert.match(h, /How much is Lattafa Khamrah in Sri Lanka\?/); assert.match(h, /costs LKR 13,000/); assert.match(h, /Yes\. It is in stock/);
  const p = data(h).find((x) => x['@type'] === 'Product'); assert.equal(p.offers.shippingDetails.shippingRate.value, 500); assert.ok(p.additionalProperty.length >= 3);
  H.db.run("UPDATE products SET stock=0 WHERE id='khamrah'"); h = (await get('/product/khamrah')).html; assert.match(h, /It is sold out now/); assert.doesNotMatch(h, /Yes\. It is in stock/);
  assert.match((await get('/product/oud-wood')).html, /Yes\. You pay in cash when the parcel arrives, in 10 to 15 days/);
  assert.equal(p.offers.hasMerchantReturnPolicy.merchantReturnDays, 5); assert.equal(p.offers.shippingDetails.deliveryTime.transitTime.maxValue, 1);
});
test('the questions page is readable for search engines', async () => {
  const f = data((await get('/faq')).html).find((x) => x['@type'] === 'FAQPage'); assert.ok(f.mainEntity.length >= 8);
  for (const q of f.mainEntity) { assert.ok(q.name.endsWith('?')); assert.ok(q.acceptedAnswer.text.length > 5); assert.doesNotMatch(q.acceptedAnswer.text, /[<{]/); }
});
test('return policy says 5 days, delivery 2 working days, and the bots are welcome', async () => {
  const r = (await get('/return-policy')).html; assert.match(r, /You have 5 days/); assert.doesNotMatch(r.split('<main>')[1].split('</main>')[0], /\{\w+\}/); assert.doesNotMatch(r, /content="[^"]*\{ret\}/);
  assert.match((await get('/delivery-info')).html, /within 2 working days/); const t = (await get('/robots.txt')).html;
  for (const b of ['OAI-SearchBot', 'Claude-SearchBot', 'Google-Extended']) assert.ok(t.includes('User-agent: ' + b)); assert.doesNotMatch(t, /Disallow: \/$/m);
});
test('the owner\'s new Khamrah price runs once and never over an admin edit', () => {
  const C = require('../server/services/commerce'); H.db.run("DELETE FROM settings WHERE key='repriced:khamrah:13000'"); H.db.run("UPDATE products SET price=15000 WHERE id='khamrah'"); C.repriceOnce();
  assert.equal(H.db.get("SELECT price FROM products WHERE id='khamrah'").price, 13000); H.db.run("UPDATE products SET price=15000 WHERE id='khamrah'"); C.repriceOnce(); assert.equal(H.db.get("SELECT price FROM products WHERE id='khamrah'").price, 15000);
});
test('only changed public pages are announced to search engines', async () => {
  const N = require('../server/services/indexnow'); let sent = []; const send = async (u, o) => { sent = JSON.parse(o.body).urlList; return { status: 202 }; };
  assert.ok(await N.run(base, { force: true, send }) > 10); assert.ok(sent.every((u) => !/admin|order\/|account|checkout/.test(u)));
  assert.equal(await N.run(base, { force: true, send }), 0); H.db.run("UPDATE products SET price=price+100 WHERE id='yara'"); await N.run(base, { force: true, send }); assert.ok(sent.some((u) => u.endsWith('/product/yara'))); assert.ok(!sent.some((u) => u.endsWith('/product/lion')));
  assert.equal((await get(`/${N.KEY}.txt`)).html, N.KEY);
});
test('the article about originals waits as a draft', async () => { assert.equal((await get('/blog/are-ceylon-dusk-perfumes-original')).status, 404); });
test('the hot weather answer names only fresh perfumes in stock, on the page and in the search data', async () => {
  const read = async () => { const h = (await get('/faq')).html; return { h, a: data(h).find((x) => x['@type'] === 'FAQPage').mainEntity.find((q) => /hot, humid weather/.test(q.name)).acceptedAnswer.text }; };
  let { h, a } = await read(); assert.match(h, /href="\/product\/hawas-ice"/); assert.match(a, /^A light, fresh perfume/); assert.match(a, /Rasasi Hawas Ice \(100 ml, LKR 13,100\)/); assert.doesNotMatch(a, /Khamrah|[{\[]/);
  H.db.run("UPDATE products SET stock=0 WHERE id='hawas-ice'"); ({ h, a } = await read()); assert.doesNotMatch(a, /Hawas Ice/); assert.match(a, /Hawas for Him/);
  H.db.run("UPDATE products SET stock=0 WHERE family='Fresh'"); ({ a } = await read()); assert.match(a, /sold out now/);
});
test('articles link to the brand and kind pages that fit them', async () => {
  const set = (slug) => H.db.run("UPDATE posts SET status='published', publish_at=1 WHERE slug=?", slug), links = async (slug) => (await get('/blog/' + slug)).html.split('See the perfumes</h2>')[1].split('</nav>')[0];
  let l = await links('sri-lanka-spices-in-perfume'); assert.match(l, /\/brands\/lattafa"/); assert.match(l, /\/perfumes\/unisex"/); assert.doesNotMatch(l, /armaf|women/);
  set('edt-edp-parfum-difference'); l = await links('edt-edp-parfum-difference'); assert.match(l, /\/brands\/armaf"/); assert.match(l, /\/perfumes\/women"/);
});
test('who we are is said the same way on the FAQ, about us and in the search data, from the shop itself', async () => {
  const all = H.db.all('SELECT price FROM products WHERE active=1').map((r) => r.price), lo = Math.min(...all).toLocaleString('en-US'), hi = Math.max(...all).toLocaleString('en-US');
  const says = new RegExp(`We sell ${all.length} perfumes from \\d+ brands, such as [^.]+, priced from LKR ${lo} to LKR ${hi}\\.`);
  const f = data((await get('/faq')).html).find((x) => x['@type'] === 'FAQPage').mainEntity, about = (await get('/about-us')).html;
  assert.match(f.find((q) => q.name === 'What is Ceylon Dusk?').acceptedAnswer.text, says); assert.match(f.find((q) => q.name === 'Is ceylondusk.lk a real shop?').acceptedAnswer.text, /^Yes\. You pay in cash when the parcel arrives/);
  assert.match(about, says); for (const h of [about, (await get('/')).html]) { const o = data(h).find((x) => x['@type'] === 'OnlineStore'); assert.match(o.description, says); assert.equal(o.alternateName, 'ceylondusk.lk'); }
});
