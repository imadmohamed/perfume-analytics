'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pa-test-'));
Object.assign(process.env, { DATA_DIR: dir, DISABLE_JOBS: '1', ALLOW_HEADLESS: '1', ADMIN_PASSWORD: 'Test-Password-123', ADMIN_EMAIL: 'owner@example.com', LOGIN_RATE_MAX: '1000', ORDER_RATE_MAX: '1000' });
const { createApps } = require('../server/index');
const db = require('../server/db');
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

let server, base;
const getBase = () => base;
async function start() {
  require('../server/services/settings').set('customer_sms', { enabled: true }); // off by default; the SMS tests need it on
  const { store } = createApps();
  await new Promise((r) => (server = store.listen(0, r)));
  base = `http://127.0.0.1:${server.address().port}`;
  return base;
}
const stop = () => new Promise((r) => server.close(r));

// minimal browser-like client with a cookie jar
class Client {
  constructor(headers = {}) { this.jar = {}; this.headers = headers; }
  async req(method, url, body, extra = {}) {
    const h = { 'user-agent': UA, cookie: Object.entries(this.jar).map(([k, v]) => `${k}=${v}`).join('; '), ...this.headers, ...extra };
    if (body !== undefined) h['content-type'] = 'application/json';
    const res = await fetch(base + url, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
    for (const c of res.headers.getSetCookie()) { const [kv] = c.split(';'); const i = kv.indexOf('='); const k = kv.slice(0, i), v = kv.slice(i + 1); if (/Max-Age=0|Expires=Thu, 01 Jan 1970/i.test(c)) delete this.jar[k]; else this.jar[k] = v; }
    const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, json, text, headers: res.headers };
  }
  get(u, x) { return this.req('GET', u, undefined, x); }
  post(u, b, x) { return this.req('POST', u, b || {}, x); }
  put(u, b) { return this.req('PUT', u, b); }
  patch(u, b) { return this.req('PATCH', u, b); }
  del(u, b) { return this.req('DELETE', u, b); }
  async consent(c) { return this.post('/api/t/consent', { consent_id: 'consent_' + Math.random().toString(36).slice(2, 12), ...c }); }
  collect(events, meta = {}) { return this.post('/api/t/collect', { events, meta }); }
}
async function admin(email = 'owner@example.com', password = 'Test-Password-123') {
  const c = new Client({ 'x-admin-csrf': '1' });
  const r = await c.post('/api/admin/login', { email, password });
  if (r.status !== 200) throw new Error('admin login failed ' + r.status);
  return c;
}
let n = 0;
const pv = (path = '/', extra = {}) => ({ t: 'page_view', path, url: 'http://x' + path, pv: 'pv_' + Date.now() + '_' + (n++) + '_abcd', id: 'ev_' + Date.now() + '_' + n + '_abcd', ...extra });
module.exports = { getBase, start, stop, Client, admin, db, pv, dir };
