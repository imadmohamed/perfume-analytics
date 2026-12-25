'use strict';
process.env.STORE_ORIGIN = 'https://shop.example';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const H = require('./helpers');
const blog = require('../server/services/blog');
before(() => H.start()); after(() => H.stop());
const data = (html) => [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
const c = () => new H.Client();

test('an article marked "status: published" goes live by itself, with its cover, perfumes and links', async () => {
  const p = H.db.get("SELECT * FROM posts WHERE slug='sri-lanka-spices-in-perfume'"); assert.equal(p.status, 'published'); assert.ok(p.publish_at <= Date.now());
  assert.ok(require('fs').existsSync(require('path').join(__dirname, '..', 'public', p.cover)));
  const r = await c().get('/blog/sri-lanka-spices-in-perfume'); assert.equal(r.status, 200); assert.match(r.text, /href="\/product\/khamrah"/); assert.match(r.text, /href="https:\/\/www\.srilankabusiness\.com/); assert.ok(!/\]\(|\*\*/.test(r.text));
  H.db.run('DELETE FROM posts WHERE id=?', p.id); // the tests below start from drafts only
});
test('shipped articles arrive as drafts, are not public, and are not brought back after deletion', async () => {
  const n = H.db.get('SELECT COUNT(*) n FROM posts').n; assert.ok(n >= 7);
  assert.equal((await c().get('/blog/ceylon-cinnamon-in-perfume')).status, 404); assert.ok(!(await c().get('/sitemap.xml')).text.includes('/blog'));
  assert.match((await c().get('/blog')).text, /noindex/);
  H.db.run("DELETE FROM posts WHERE slug='store-perfume-hot-humid-climate'"); blog.seed(); assert.equal(H.db.get('SELECT COUNT(*) n FROM posts').n, n - 1);
});
test('approve all: one now, one per day at 8:00, future ones stay hidden and links to them are plain text', async () => {
  const owner = await H.admin(); assert.notEqual((await c().post('/api/admin/posts/approve-all')).status, 200);
  assert.equal((await owner.post('/api/admin/posts/approve-all')).json.approved, 6);
  const t = H.db.all('SELECT publish_at p FROM posts ORDER BY publish_at').map((x) => x.p); assert.ok(t[0] <= Date.now());
  const tz = require('../server/services/settings').get('timezone');
  for (let i = 1; i < t.length; i++) { assert.equal(new Date(t[i]).toLocaleTimeString('en-GB', { timeZone: tz }), '08:00:00'); assert.ok(t[i] > t[i - 1] && t[i] - t[i - 1] < 2 * 86400000); }
  assert.equal(blog.live().length, 1); const first = blog.live()[0];
  const page = await c().get('/blog/' + first.slug); assert.equal(page.status, 200); assert.match(page.text, /<link rel="canonical" href="https:\/\/shop\.example\/blog\//);
  assert.equal(data(page.text).find((x) => x['@type'] === 'BlogPosting').headline, first.title); assert.match(page.text, /<table>/);
  const later = H.db.get('SELECT slug FROM posts WHERE publish_at>?', Date.now()).slug; assert.equal((await c().get('/blog/' + later)).status, 404);
  assert.equal(blog.render(`[x](/blog/${later})`), '<p>x</p>'); assert.match(blog.render('[x](/product/a)'), /<a href="\/product\/a">x<\/a>/);
  const map = (await c().get('/sitemap.xml')).text; assert.ok(map.includes('/blog/' + first.slug) && !map.includes(later) && map.includes('/product/citrus-medina'));
});
test('article text cannot carry scripts or odd links', () => {
  const h = blog.render('<img src=x onerror=alert(1)>\n\n[a](javascript:alert(1)) [b](//evil.example) [c](https://ok.example/"onclick=x)\n\n## <b>h</b>\n- **bold** *it*');
  assert.ok(!/<img|href="javascript|href="\/\/|"onclick/.test(h), h); assert.match(h, /<strong>bold<\/strong> <em>it<\/em>/);
});
test('editor: checks input, unique address, take offline', async () => {
  const o = await H.admin(), base = { title: 'My first test', body: 'Hello there', products: ['citrus-medina', 'nope'], status: 'published' };
  assert.equal((await o.post('/api/admin/posts', { title: '', body: 'x' })).status, 400); assert.equal((await o.post('/api/admin/posts', { ...base, cover: 'https://x/y.jpg' })).status, 400);
  const id = (await o.post('/api/admin/posts', base)).json.id; assert.equal((await o.post('/api/admin/posts', base)).status, 409);
  const page = (await c().get('/blog/my-first-test')).text; assert.match(page, /href="\/product\/citrus-medina"/); assert.match((await c().get('/product/citrus-medina')).text, /my-first-test/);
  assert.equal((await o.put('/api/admin/posts/' + id, { ...base, status: 'draft' })).status, 200); assert.equal((await c().get('/blog/my-first-test')).status, 404);
});
test('search engines: product data, readable text without scripts, real 404, robots never names the admin', async () => {
  const p = await c().get('/product/citrus-medina'), d = data(p.text).find((x) => x['@type'] === 'Product');
  assert.equal(d.offers.priceCurrency, 'LKR'); assert.ok(d.offers.price > 0); assert.equal(d.aggregateRating, undefined, 'no invented ratings'); assert.match(p.text, /<h1>[\s\S]*Citrus Medina<\/span><\/h1>/); assert.match(p.text, /<title>[^<]*price in Sri Lanka/);
  assert.equal((await c().get('/product/none')).status, 404);
  const home = (await c().get('/')).text; assert.match(home, /href="\/product\/citrus-medina"/); assert.match(home, /<title>Arabian Perfumes in Sri Lanka/);
  const r = (await c().get('/robots.txt')).text; assert.match(r, /Sitemap: https:\/\/shop\.example\/sitemap\.xml/); assert.ok(!/admin|api/i.test(r));
});
