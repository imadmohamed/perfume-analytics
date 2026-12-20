'use strict';
/**
 * DEV-ONLY traffic generator. It drives the REAL public tracking + store APIs exactly like the browser SDK does
 * (consent -> collect batches -> store actions), so the dashboards can be exercised with data that went through the
 * production code path. It writes nothing to analytics tables directly, except an optional "--spread" step that
 * back-dates a visitor's rows so charts cover several days.   Usage: node scripts/simulate.js [visitors=80] [--spread]
 */
const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const BASE = process.env.BASE || 'http://localhost:3000';
const DB = process.env.DB_FILE || path.join(process.env.DATA_DIR || path.join(__dirname, '..', 'data'), 'analytics.db');
const N = +(process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : 80), SPREAD = process.argv.includes('--spread');
const db = new DatabaseSync(DB);
const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1)), pick = (a) => a[Math.floor(Math.random() * a.length)], chance = (p) => Math.random() < p;
const uid = () => crypto.randomUUID();

const UAS = [
  ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15', 'd'],
  ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36', 'd'],
  ['Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1', 'm'],
  ['Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36', 'm'],
  ['Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Instagram 320.0', 'm'],
  ['Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:125.0) Gecko/20100101 Firefox/125.0', 'd'],
];
const IPS = ['86.98.10.5', '5.31.20.9', '82.145.40.12', '8.8.8.8', '81.2.69.142', '185.60.216.35', '103.21.244.1', '78.46.12.9', '2.50.100.3', '94.200.10.4'];
const TRAFFIC = [
  { w: 22, url: '/', ref: '' }, { w: 18, url: '/', ref: 'https://www.google.com/' }, { w: 8, url: '/', ref: 'https://www.bing.com/' },
  { w: 12, url: '/?utm_source=google&utm_medium=cpc&utm_campaign=oud_search_dec&gclid=Cj0K1', ref: 'https://www.google.com/' },
  { w: 12, url: '/?utm_source=instagram&utm_medium=paid_social&utm_campaign=winter_gifting&fbclid=IwAR1', ref: 'https://l.instagram.com/' },
  { w: 6, url: '/?utm_source=tiktok&utm_medium=paid_social&utm_campaign=rose_launch&ttclid=E.C.P1', ref: '' },
  { w: 6, url: '/?utm_source=newsletter&utm_medium=email&utm_campaign=december_offers', ref: '' },
  { w: 5, url: '/', ref: 'https://www.fragrantica.com/' }, { w: 6, url: '/', ref: 'https://www.instagram.com/' },
  { w: 5, url: '/?utm_source=influencer_amal&utm_medium=influencer&utm_campaign=amal_oud_review', ref: 'https://www.youtube.com/' },
];
const pickTraffic = () => { let r = Math.random() * TRAFFIC.reduce((a, t) => a + t.w, 0); for (const t of TRAFFIC) { if ((r -= t.w) < 0) return t; } return TRAFFIC[0]; };
const NAMES = ['Aisha Khan', 'Omar Haddad', 'Layla Mansour', 'Yusuf Ali', 'Sara Ibrahim', 'Khalid Nasser', 'Mariam Said', 'Hassan Farouk', 'Noor Rahman', 'Fatima Zahra', 'Rashid Al Maktoum', 'Dana Cohen', 'Priya Nair', 'Tom Becker', 'Elena Rossi'];

class Browser {
  constructor() { const [ua, vp] = pick(UAS); this.ua = ua; this.vp = vp; this.ip = pick(IPS); this.jar = {}; this.path = '/'; }
  async req(method, url, body, headers = {}) {
    const cookie = Object.entries(this.jar).map(([k, v]) => `${k}=${v}`).join('; ');
    const r = await fetch(BASE + url, { method, headers: { 'content-type': 'application/json', 'user-agent': this.ua, 'x-forwarded-for': this.ip, cookie, 'x-pa-path': this.path, ...headers }, body: body ? JSON.stringify(body) : undefined, redirect: 'manual' });
    for (const c of r.headers.getSetCookie?.() || []) { const [kv] = c.split(';'); const i = kv.indexOf('='); const k = kv.slice(0, i), v = kv.slice(i + 1); if (/Max-Age=0|Expires=Thu, 01 Jan 1970/i.test(c)) delete this.jar[k]; else this.jar[k] = v; }
    return { status: r.status, json: await r.json().catch(() => ({})) };
  }
  consent(c) { this.cid = uid(); return this.req('POST', '/api/t/consent', { consent_id: this.cid, source: 'banner', ...c }); }
  collect(events) { return this.req('POST', '/api/t/collect', { events, meta: { lang: 'en-US', tz: 'Asia/Dubai', fbp: this.jar.pa_vid ? 'fb.1.1700000000000.123456789' : undefined } }); }
  async visit(p, { url, ref, product, seconds = rnd(8, 70), scroll = rnd(15, 100), clicks = rnd(0, 3), extra = [] } = {}) {
    this.path = p; const pv = uid(), evs = [];
    evs.push({ t: 'page_view', id: uid(), pv, path: p, url: url || p, ref: ref || '', title: p, vp: this.vp, doc_h: this.vp === 'm' ? 3200 : 1900, product_id: product });
    await this.collect([...evs, ...extra]);
    const out = [];
    for (let i = 0; i < clicks; i++) out.push({ t: 'click', pv, x: +(Math.random() * 100).toFixed(1), y: rnd(80, 1600), doc_h: 1900, vp: this.vp, sel: pick(['a.nav', 'button.btn', 'img', 'a[pa:logo]', 'div.card']), label: pick(['Add to bag', 'Shop', 'Oud', 'Wishlist', null]), rage: chance(0.03) ? 1 : 0 });
    out.push({ t: 'hb', pv, active: Math.min(seconds, 15) * 1000, scroll, doc_h: 1900 });
    out.push({ t: 'attn', path: p, vp: this.vp, b: { [rnd(0, 6)]: rnd(1000, 9000), [rnd(7, 15)]: rnd(500, 5000) } });
    if (seconds > 15) out.push({ t: 'hb', pv, active: (seconds - 15) * 1000, scroll, doc_h: 1900 });
    await this.collect(out);
    return pv;
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function run() {
  const catalog = (await (await fetch(BASE + '/api/store/products')).json()).products;
  const fams = [...new Set(catalog.map((p) => p.family))].filter((f) => f !== 'Mixed');
  const stats = { visitors: 0, orders: 0, carts: 0, registered: 0, consent: { all: 0, analytics: 0, none: 0 } };
  for (let n = 0; n < N; n++) {
    const b = new Browser(), t = pickTraffic();
    const roll = Math.random();
    const mode = roll < 0.72 ? 'all' : roll < 0.87 ? 'analytics' : 'none';
    stats.consent[mode]++;
    const c = mode === 'all' ? { analytics: true, recording: true, marketing: true, personalisation: true } : mode === 'analytics' ? { analytics: true, recording: false, marketing: false, personalisation: false } : { analytics: false };
    await b.consent(c);
    stats.visitors++;
    const tracked = c.analytics;
    const fam = pick(fams), pool = catalog.filter((p) => p.family === fam), others = catalog;
    await b.visit('/', { url: t.url, ref: t.ref });
    // browse
    const nViews = pick([1, 1, 2, 3, 3, 4, 6]);
    const viewed = [];
    if (chance(0.5)) { const q = pick(['oud', 'rose', 'vanilla', 'saffron', 'musk', 'citrus', 'amber']); b.path = '/'; await b.req('GET', `/api/store/products?q=${q}&log=1`); await b.visit('/?q=' + q, { seconds: rnd(5, 25) }); }
    if (chance(0.5)) { await b.collect([{ t: 'ev', id: uid(), name: 'view_item_list', path: '/', props: { list: 'filter', family: fam } }]); }
    for (let i = 0; i < nViews; i++) {
      const p = chance(0.75) ? pick(pool) : pick(others); viewed.push(p);
      b.path = '/product/' + p.id;
      await b.req('GET', '/api/store/products/' + p.id);
      await b.visit('/product/' + p.id, { product: p.id, seconds: rnd(10, 90), scroll: rnd(20, 100), clicks: rnd(0, 4), extra: [{ t: 'ev', id: uid(), name: 'view_item', path: '/product/' + p.id, props: { product_id: p.id, name: p.name, price: p.price, category: p.category, brand: p.brand } }] });
      if (chance(0.25)) await b.req('POST', '/api/store/wishlist/' + p.id);
      if (chance(0.22) && p.in_stock) { const r = await b.req('POST', '/api/store/cart/items', { product_id: p.id, qty: chance(0.2) ? 2 : 1 }); if (r.status === 200) b._cart = true; }
    }
    const identify = tracked && chance(0.45);
    let registered = false;
    if (b._cart) {
      stats.carts++;
      b.path = '/cart'; await b.visit('/cart', { seconds: rnd(8, 40) });
      if (chance(0.15)) { const p = viewed[0]; await b.req('PATCH', '/api/store/cart/items/' + p.id, { qty: 0 }); }
      const willBuy = chance(0.5);
      if (chance(0.35) || willBuy) { // register / login to be identifiable (optional step in real life)
        if (identify || chance(0.4)) {
          const nm = pick(NAMES), email = `${nm.toLowerCase().replace(/[^a-z]/g, '.')}.${n}@example.com`;
          const r = await b.req('POST', '/api/store/auth/register', { name: nm, email, phone: '+9715' + rnd(10000000, 99999999), password: 'Sup3r-secret-pw', consents: { email: chance(0.7), sms: chance(0.3), whatsapp: chance(0.35), ads: chance(0.4) } });
          if (r.status === 200) { registered = true; stats.registered++; b.email = email; b.name = nm; }
        }
        b.path = '/checkout';
        const k = await b.req('POST', '/api/store/checkout/start');
        await b.visit('/checkout', { seconds: rnd(15, 80) });
        if (k.status === 200 && willBuy) {
          const nm = b.name || pick(NAMES);
          const r = await b.req('POST', '/api/store/checkout/complete', { name: nm, email: b.email || `guest.${n}@example.com`, phone: '+9715' + rnd(10000000, 99999999), address: { line1: 'Villa ' + rnd(1, 99), city: 'Dubai', country: 'United Arab Emirates' }, payment_method: pick(['cod', 'card_hosted']), consents: { email: chance(0.6), sms: chance(0.2), whatsapp: chance(0.3), ads: chance(0.3) } });
          if (r.status === 200) { stats.orders++; await b.visit('/order-confirmation', { seconds: rnd(5, 20) }); }
        }
      }
    } else if (identify && chance(0.2)) {
      await b.req('POST', '/api/store/enquiry', { name: pick(NAMES), email: `lead.${n}@example.com`, phone: '+9715' + rnd(10000000, 99999999), message: 'Do you have a sample of this?', product_id: viewed[0]?.id, consents: { email: true } });
    }
    // recording (only if the recording consent was given)
    if (c.recording && chance(0.5)) {
      const ts = Date.now(); const sid = (b.jar.pa_sid || '');
      const ev = [{ type: 4, data: { href: BASE + '/', width: 1280, height: 800 }, timestamp: ts }, { type: 2, data: { node: { type: 0, childNodes: [] }, initialOffset: { top: 0, left: 0 } }, timestamp: ts + 1 }, { type: 3, data: { source: 5, text: 'my-secret-typed-text', id: 3 }, timestamp: ts + 500 }];
      await b.req('POST', '/api/t/recording', { rid: sid, seq: rnd(1, 1e9), events: ev, path: '/' });
    }
    // second (returning) visit for some: age the session beyond the 30 min timeout, then come back later
    if (tracked && chance(0.35)) {
      db.exec(`UPDATE sessions SET last_activity=last_activity-7200000, started_at=started_at-7200000 WHERE visitor_id=(SELECT id FROM visitors WHERE id='${b.jar.pa_vid}')`);
      await b.visit('/', { ref: '', url: '/?utm_source=newsletter&utm_medium=email&utm_campaign=december_offers', seconds: rnd(5, 40) });
      if (chance(0.5)) { const p = pick(pool); b.path = '/product/' + p.id; await b.req('GET', '/api/store/products/' + p.id); await b.visit('/product/' + p.id, { product: p.id, extra: [{ t: 'ev', id: uid(), name: 'view_item', path: '/product/' + p.id, props: { product_id: p.id } }] }); }
    }
    // spread history over the past ~3 weeks
    if (SPREAD && b.jar.pa_vid) {
      const days = rnd(0, 20), ms = days * 86400000, v = b.jar.pa_vid, q = (s) => db.exec(s);
      q(`UPDATE events SET ts=ts-${ms} WHERE visitor_id='${v}'`); q(`UPDATE sessions SET started_at=started_at-${ms}, last_activity=last_activity-${ms} WHERE visitor_id='${v}'`);
      q(`UPDATE pageviews SET ts=ts-${ms}, last_ts=last_ts-${ms} WHERE visitor_id='${v}'`); q(`UPDATE visitors SET first_seen=first_seen-${ms}, last_seen=last_seen-${ms} WHERE id='${v}'`);
      q(`UPDATE clicks SET ts=ts-${ms} WHERE session_id IN (SELECT id FROM sessions WHERE visitor_id='${v}')`);
      q(`UPDATE orders SET created_at=created_at-${ms} WHERE visitor_id='${v}'`); q(`UPDATE carts SET updated_at=updated_at-${ms}, created_at=created_at-${ms} WHERE visitor_id='${v}'`);
      q(`UPDATE checkouts SET updated_at=updated_at-${ms}, started_at=started_at-${ms} WHERE visitor_id='${v}'`); q(`UPDATE search_queries SET ts=ts-${ms} WHERE visitor_id='${v}'`);
    }
    if (n % 20 === 19) process.stdout.write(`  ${n + 1}/${N}\n`);
  }
  // make idle carts / checkouts old enough to count as abandoned, then run the background jobs through the admin API
  db.exec(`UPDATE carts SET updated_at=updated_at-${3 * 3600000} WHERE status='open'; UPDATE checkouts SET updated_at=updated_at-${3 * 3600000} WHERE status='started'`);
  console.log('Simulation finished', JSON.stringify(stats));
}
run().catch((e) => { console.error(e); process.exit(1); });
