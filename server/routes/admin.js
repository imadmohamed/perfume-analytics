'use strict';
// Admin analytics API. Every number is computed from the persistent tables at request time (no hard-coded sample data).
const express = require('express');
const zlib = require('zlib');
const db = require('../db');
const C = require('../crypto');
const A = require('../auth');
const S = require('../services/settings');
const U = require('../services/util');
const crm = require('../services/crm');
const scoring = require('../services/scoring');
const segments = require('../services/segments');

const r = express.Router();
const h = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const read = [A.requirePerm('analytics.read')];

// ---------- helpers ----------
function tzOffsetMs(tz) {
  const d = new Date(), p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(d).map((x) => [x.type, x.value]));
  return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - d.getTime()) / 60000) * 60000;
}
function range(req) {
  const off = tzOffsetMs(S.get('timezone')), DAY = 86400000;
  const today = new Date(Date.now() + off).toISOString().slice(0, 10);
  const toStr = /^\d{4}-\d\d-\d\d$/.test(req.query.to || '') ? req.query.to : today;
  const fromStr = /^\d{4}-\d\d-\d\d$/.test(req.query.from || '') ? req.query.from : new Date(Date.parse(toStr + 'T00:00:00Z') - 29 * DAY).toISOString().slice(0, 10);
  const from = Date.parse(fromStr + 'T00:00:00Z') - off, to = Date.parse(toStr + 'T00:00:00Z') - off + DAY - 1;
  const hourly = to - from <= 2 * DAY;
  return { from, to, off, fromStr, toStr, hourly, bucket: (col) => `strftime('${hourly ? '%Y-%m-%d %H:00' : '%Y-%m-%d'}', (${col} + ${off}) / 1000, 'unixepoch')` };
}
const page = (req) => { const limit = Math.min(+req.query.limit || 50, 500), p = Math.max(1, +req.query.page || 1); return { limit, offset: (p - 1) * limit, page: p }; };
const maskPII = (req) => !A.can(req.admin.role, 'customers.read_pii');
const pid = crm.publicId;
const pct = (a, b) => (b ? +((a / b) * 100).toFixed(1) : 0);

function sendCsv(req, res, rows, cols, name, { pii = false } = {}) {
  if (!A.can(req.admin.role, 'export.csv')) return res.status(403).json({ error: 'Not permitted to export' });
  if (pii && !A.can(req.admin.role, 'export.pii')) return res.status(403).json({ error: 'Not permitted to export personal data' });
  A.audit(req.admin, 'export_csv', name, { rows: rows.length, pii });
  res.set('Content-Type', 'text/csv; charset=utf-8').set('Content-Disposition', `attachment; filename="${name}-${new Date().toISOString().slice(0, 10)}.csv"`).send(U.toCsv(rows, cols));
}

r.get('/me', (req, res) => res.json({ user: A.publicUser(db.get('SELECT * FROM admin_users WHERE id=?', req.admin.id)), timezone: S.get('timezone'), currency: S.get('currency') }));

// ---------- 1. Overview ----------
r.get('/overview', ...read, h((req, res) => {
  const R = range(req), W = [R.from, R.to];
  const s = db.get(`SELECT COUNT(*) sessions, COUNT(DISTINCT visitor_id) visitors, SUM(is_new_visitor) new_sessions, SUM(engaged) engaged, SUM(converted) converted,
      AVG(MAX(last_activity - started_at, active_ms)) avg_duration, AVG(active_ms) avg_active, SUM(pageviews) pageviews, SUM(clicks) clicks FROM sessions WHERE started_at BETWEEN ? AND ?`, ...W);
  const newVisitors = db.get('SELECT COUNT(*) n FROM visitors WHERE first_seen BETWEEN ? AND ?', ...W).n;
  const o = db.get("SELECT COUNT(*) orders, COALESCE(SUM(total),0) revenue, COUNT(DISTINCT customer_id) buyers FROM orders WHERE created_at BETWEEN ? AND ? AND status NOT IN ('cancelled','awaiting_payment')", ...W);
  const ts = db.all(`SELECT ${R.bucket('started_at')} d, COUNT(*) sessions, COUNT(DISTINCT visitor_id) visitors, SUM(pageviews) pageviews FROM sessions WHERE started_at BETWEEN ? AND ? GROUP BY d ORDER BY d`, ...W);
  const ots = db.all(`SELECT ${R.bucket('created_at')} d, COUNT(*) orders, SUM(total) revenue FROM orders WHERE created_at BETWEEN ? AND ? AND status NOT IN ('cancelled','awaiting_payment') GROUP BY d`, ...W);
  const om = Object.fromEntries(ots.map((x) => [x.d, x]));
  const series = ts.map((x) => ({ ...x, orders: om[x.d]?.orders || 0, revenue: om[x.d]?.revenue || 0 }));
  for (const x of ots) if (!ts.find((t) => t.d === x.d)) series.push({ d: x.d, sessions: 0, visitors: 0, pageviews: 0, orders: x.orders, revenue: x.revenue });
  series.sort((a, b) => a.d.localeCompare(b.d));
  const topPages = db.all(`SELECT path, COUNT(*) views, COUNT(DISTINCT visitor_id) visitors, ROUND(AVG(active_ms)/1000.0,1) avg_time_s, ROUND(AVG(max_scroll)) avg_scroll FROM pageviews WHERE ts BETWEEN ? AND ? GROUP BY path ORDER BY views DESC LIMIT 10`, ...W);
  const entry = db.all('SELECT entry_path path, COUNT(*) sessions FROM sessions WHERE started_at BETWEEN ? AND ? GROUP BY entry_path ORDER BY sessions DESC LIMIT 8', ...W);
  const exit = db.all('SELECT exit_path path, COUNT(*) sessions FROM sessions WHERE started_at BETWEEN ? AND ? AND pageviews>0 GROUP BY exit_path ORDER BY sessions DESC LIMIT 8', ...W);
  const dim = (col, lim = 8) => db.all(`SELECT COALESCE(${col},'Unknown') name, COUNT(*) sessions FROM sessions WHERE started_at BETWEEN ? AND ? GROUP BY 1 ORDER BY sessions DESC LIMIT ${lim}`, ...W);
  const returning = s.sessions - (s.new_sessions || 0);
  const first = db.get('SELECT MIN(first_seen) t FROM visitors').t;
  res.json({
    range: { from: R.fromStr, to: R.toStr, hourly: R.hourly }, has_data: s.sessions > 0 || o.orders > 0, collecting_since: first,
    kpis: { visitors: s.visitors, new_visitors: newVisitors, sessions: s.sessions, returning_sessions: returning, pageviews: s.pageviews || 0, clicks: s.clicks || 0, avg_session_s: Math.round((s.avg_duration || 0) / 1000), avg_active_s: Math.round((s.avg_active || 0) / 1000),
      engagement_rate: pct(s.engaged, s.sessions), bounce_rate: s.sessions ? +(100 - pct(s.engaged, s.sessions)).toFixed(1) : 0, orders: o.orders, revenue: o.revenue, aov: o.orders ? o.revenue / o.orders : 0, conversion_rate: pct(s.converted, s.sessions), buyers: o.buyers,
      abandoned_carts: db.get("SELECT COUNT(*) n FROM carts WHERE status='abandoned' AND abandoned_at BETWEEN ? AND ?", ...W).n },
    series, top_pages: topPages, entry_pages: entry, exit_pages: exit,
    devices: dim('device_type'), browsers: dim('browser'), countries: dim('country'), cities: dim("CASE WHEN city IS NULL THEN NULL ELSE city || ', ' || COALESCE(country,'') END", 10), channels: dim('channel'),
    live_now: db.get('SELECT COUNT(*) n FROM sessions WHERE last_activity > ?', Date.now() - S.get('tracking').live_window_min * 60000).n,
  });
}));

// ---------- 2. Live visitors ----------
function livePayload(req) {
  const win = S.get('tracking').live_window_min, since = Date.now() - win * 60000, mask = maskPII(req);
  const sessions = db.all(`SELECT s.*, v.visit_count, v.customer_id vcust FROM sessions s JOIN visitors v ON v.id=s.visitor_id WHERE s.last_activity > ? ORDER BY s.last_activity DESC LIMIT 200`, since).map((x) => {
    const cart = db.get(`SELECT COALESCE(SUM(i.qty*i.price),0) v, COALESCE(SUM(i.qty),0) n FROM carts c JOIN cart_items i ON i.cart_id=c.id WHERE c.visitor_id=? AND c.status='open'`, x.visitor_id);
    let cust = null;
    if (x.vcust) { const row = db.get('SELECT name_enc FROM customers WHERE id=?', x.vcust); cust = { id: pid(x.vcust), name: mask ? C.maskName(C.decrypt(row?.name_enc)) : C.decrypt(row?.name_enc) }; }
    return { session_id: x.id, visitor: x.visitor_id.slice(0, 8), returning: !x.is_new_visitor, page: x.exit_path, started_at: x.started_at, last_activity: x.last_activity, active_s: Math.round(x.active_ms / 1000), pageviews: x.pageviews, device: x.device_type, browser: x.browser, country: x.country, city: x.city, source: x.source, medium: x.medium, channel: x.channel, campaign: x.campaign, cart_value: cart.v, cart_items: cart.n, customer: cust };
  });
  const feed = db.all(`SELECT e.ts, e.name, e.path, e.product_id, p.name product, e.visitor_id, e.props FROM events e LEFT JOIN products p ON p.id=e.product_id WHERE e.ts > ? AND e.name NOT IN ('identify') ORDER BY e.id DESC LIMIT 40`, since)
    .map((e) => ({ ts: e.ts, name: e.name, path: e.path, product: e.product, visitor: e.visitor_id.slice(0, 8) }));
  const perMin = db.all('SELECT (ts/60000) m, COUNT(*) n FROM events WHERE ts > ? GROUP BY m', Date.now() - 30 * 60000);
  const mm = Object.fromEntries(perMin.map((x) => [x.m, x.n])), nowM = Math.floor(Date.now() / 60000);
  const activity = Array.from({ length: 30 }, (_, i) => ({ minute: nowM - 29 + i, events: mm[nowM - 29 + i] || 0 }));
  const count = (key) => Object.entries(sessions.reduce((a, s) => { const k = s[key] || 'Unknown'; a[k] = (a[k] || 0) + 1; return a; }, {})).map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n);
  const pages = Object.entries(sessions.reduce((a, s) => { a[s.page] = (a[s.page] || 0) + 1; return a; }, {})).map(([path, n]) => ({ path, n })).sort((a, b) => b.n - a.n);
  return { window_min: win, active: sessions.length, in_checkout: db.get("SELECT COUNT(*) n FROM checkouts WHERE status='started' AND updated_at>?", since).n, with_cart: sessions.filter((s) => s.cart_items > 0).length, sessions, feed, activity, pages, devices: count('device'), countries: count('country'), channels: count('channel'), ts: Date.now() };
}
r.get('/live', ...read, h((req, res) => res.json(livePayload(req))));
r.get('/live/stream', ...read, (req, res) => {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' }).flushHeaders();
  const send = () => { try { res.write(`data: ${JSON.stringify(livePayload(req))}\n\n`); } catch {} };
  send(); const t = setInterval(send, 4000);
  req.on('close', () => clearInterval(t));
});

// ---------- 3. Visitor activity ----------
function activityQuery(req) {
  const R = range(req), w = ['s.started_at BETWEEN ? AND ?'], p = [R.from, R.to], q = String(req.query.q || '').trim();
  if (req.query.device) { w.push('s.device_type=?'); p.push(req.query.device); }
  if (req.query.channel) { w.push('s.channel=?'); p.push(req.query.channel); }
  if (req.query.country) { w.push('s.country=?'); p.push(req.query.country); }
  if (req.query.type === 'new') w.push('s.is_new_visitor=1'); else if (req.query.type === 'returning') w.push('s.is_new_visitor=0');
  if (req.query.converted === '1') w.push('s.converted=1');
  if (q) {
    const cid = crm.parseId(q);
    if (C.isEmail(C.normEmail(q))) { w.push('s.customer_id = (SELECT id FROM customers WHERE email_hash=?)'); p.push(C.blind(C.normEmail(q))); }
    else if (/^CUS-/i.test(q) && cid) { w.push('s.customer_id=?'); p.push(cid); }
    else { const like = `%${q.replace(/[%_]/g, '')}%`; w.push('(s.visitor_id LIKE ? OR s.id LIKE ? OR s.city LIKE ? OR s.country LIKE ? OR s.source LIKE ? OR s.campaign LIKE ? OR s.entry_path LIKE ? OR s.exit_path LIKE ? OR s.referrer_host LIKE ?)'); p.push(like, like, like, like, like, like, like, like, like); }
  }
  return { where: w.join(' AND '), p };
}
const ACT_COLS = ['session_id', 'visitor_id', 'customer_id', 'started_at', 'duration_s', 'active_s', 'pageviews', 'clicks', 'entry_page', 'exit_page', 'source', 'medium', 'campaign', 'channel', 'referrer', 'device', 'browser', 'os', 'country', 'city', 'visitor_type', 'converted'];
const actRow = (x) => ({ session_id: x.id, visitor_id: x.visitor_id, customer_id: x.customer_id ? pid(x.customer_id) : '', started_at: x.started_at, duration_s: Math.round(Math.max(x.last_activity - x.started_at, x.active_ms) / 1000), active_s: Math.round(x.active_ms / 1000), pageviews: x.pageviews, clicks: x.clicks, entry_page: x.entry_path, exit_page: x.exit_path, source: x.source, medium: x.medium, campaign: x.campaign || '', channel: x.channel, referrer: x.referrer_host || '', device: x.device_type, browser: x.browser, os: x.os, country: x.country || '', city: x.city || '', visitor_type: x.is_new_visitor ? 'new' : 'returning', converted: x.converted ? 'yes' : 'no' });
r.get('/activity', ...read, h((req, res) => {
  const { where, p } = activityQuery(req), pg = page(req);
  if (req.query.format === 'csv') return sendCsv(req, res, db.all(`SELECT s.* FROM sessions s WHERE ${where} ORDER BY s.started_at DESC LIMIT 50000`, ...p).map(actRow), ACT_COLS, 'visitor-activity');
  const total = db.get(`SELECT COUNT(*) n FROM sessions s WHERE ${where}`, ...p).n;
  const rows = db.all(`SELECT s.* FROM sessions s WHERE ${where} ORDER BY s.started_at DESC LIMIT ? OFFSET ?`, ...p, pg.limit, pg.offset).map(actRow);
  res.json({ total, page: pg.page, limit: pg.limit, rows });
}));
r.get('/activity/session/:id', ...read, h((req, res) => {
  const s = db.get('SELECT * FROM sessions WHERE id=?', req.params.id);
  if (!s) return res.status(404).json({ error: 'Session not found' });
  res.json({ session: actRow(s), landing_url: s.landing_url,
    pageviews: db.all('SELECT path, title, ts, active_ms, max_scroll, clicks FROM pageviews WHERE session_id=? ORDER BY ts', s.id),
    events: db.all(`SELECT e.ts, e.name, e.path, p.name product, e.props, e.origin FROM events e LEFT JOIN products p ON p.id=e.product_id WHERE e.session_id=? ORDER BY e.ts, e.id`, s.id).map((e) => ({ ...e, props: e.props ? JSON.parse(e.props) : null })),
    recording: db.get('SELECT id FROM recordings WHERE session_id=?', s.id)?.id || null });
}));

// ---------- 4. Customer journey ----------
function journeyFor({ customerId, visitorId, mask }) {
  let vids = [];
  if (customerId) vids = db.all('SELECT id FROM visitors WHERE customer_id=?', customerId).map((v) => v.id);
  else if (visitorId) vids = [visitorId];
  const in_ = vids.length ? vids.map(() => '?').join(',') : "''";
  const t = [];
  for (const s of db.all(`SELECT * FROM sessions WHERE visitor_id IN (${in_})`, ...vids)) t.push({ ts: s.started_at, type: 'session', title: `Session started (${s.is_new_visitor ? 'first visit' : 'return visit'})`, detail: `${s.channel}${s.campaign ? ' · ' + s.campaign : ''} · ${s.source}/${s.medium} · ${s.device_type}/${s.browser} · ${[s.city, s.country].filter(Boolean).join(', ') || 'location unknown'}`, session_id: s.id });
  const evs = db.all(`SELECT e.ts, e.name, e.path, e.session_id, p.name product, e.props FROM events e LEFT JOIN products p ON p.id=e.product_id WHERE (e.visitor_id IN (${in_})${customerId ? ' OR e.customer_id=?' : ''}) ORDER BY e.ts LIMIT 3000`, ...vids, ...(customerId ? [customerId] : []));
  const LABEL = { page_view: 'Viewed page', view_item: 'Viewed product', view_item_list: 'Viewed list', select_item: 'Clicked product', search: 'Searched', add_to_wishlist: 'Added to wishlist', remove_from_wishlist: 'Removed from wishlist', add_to_cart: 'Added to cart', remove_from_cart: 'Removed from cart', begin_checkout: 'Started checkout', purchase: 'Purchased', cart_abandoned: 'Cart abandoned', checkout_abandoned: 'Checkout abandoned', sign_up: 'Registered', login: 'Logged in', generate_lead: 'Submitted enquiry', identify: 'Linked to customer profile', form_start: 'Started a form', share: 'Shared' };
  for (const e of evs) {
    const pr = e.props ? JSON.parse(e.props) : {};
    t.push({ ts: e.ts, type: e.name, title: LABEL[e.name] || e.name, detail: e.product || (e.name === 'search' ? `"${pr.query}" (${pr.results} results)` : e.name === 'purchase' ? `${pr.order_id} · ${pr.currency} ${pr.value}` : e.name === 'identify' ? `via ${pr.method}` : (e.name.includes('cart') || e.name === 'begin_checkout' || e.name.endsWith('abandoned')) && pr.value ? `${pr.currency || ''} ${pr.value}`.trim() : e.path || ''), path: e.path, session_id: e.session_id });
  }
  if (customerId) {
    for (const o of db.all('SELECT public_id, created_at, total, currency, status FROM orders WHERE customer_id=?', customerId)) t.push({ ts: o.created_at, type: 'order', title: `Order ${o.public_id}`, detail: `${o.currency} ${o.total} · ${o.status}` });
    for (const m of db.all("SELECT ts, channel, kind, subject, status FROM outbox WHERE customer_id=? AND status IN ('sent','dry_run','failed')", customerId)) t.push({ ts: m.ts, type: 'message', title: `${m.kind.replace(/_/g, ' ')} ${m.channel} (${m.status})`, detail: m.subject || '' });
    for (const c of db.all('SELECT ts, channel, granted, source FROM customer_consents WHERE customer_id=?', customerId)) t.push({ ts: c.ts, type: 'consent', title: `${c.granted ? 'Opted in to' : 'Opted out of'} ${c.channel}`, detail: `via ${c.source}` });
  }
  for (const c of db.all(`SELECT ts, analytics, recording, marketing, personalisation, source FROM consent_log WHERE visitor_id IN (${in_})`, ...vids)) t.push({ ts: c.ts, type: 'consent', title: 'Cookie preferences saved', detail: `analytics ${c.analytics ? 'on' : 'off'}, recording ${c.recording ? 'on' : 'off'}, marketing ${c.marketing ? 'on' : 'off'}, personalisation ${c.personalisation ? 'on' : 'off'}` });
  t.sort((a, b) => a.ts - b.ts);
  return t;
}
r.get('/journey', ...read, h((req, res) => {
  const mask = maskPII(req); let customerId = null, visitorId = null;
  const q = String(req.query.q || req.query.customer || '').trim();
  if (req.query.visitor) visitorId = String(req.query.visitor);
  else if (q) {
    if (C.isEmail(C.normEmail(q))) customerId = db.get('SELECT id FROM customers WHERE email_hash=?', C.blind(C.normEmail(q)))?.id;
    else if (/^\+?\d{7,15}$/.test(C.normPhone(q))) customerId = db.get('SELECT id FROM customers WHERE phone_hash=?', C.blind(C.normPhone(q)))?.id;
    else if (crm.parseId(q)) customerId = crm.parseId(q);
    else visitorId = db.get('SELECT id FROM visitors WHERE id LIKE ? LIMIT 1', q.replace(/[%_]/g, '') + '%')?.id;
  }
  if (!customerId && !visitorId) {
    // landing view: identified customers with the most recent activity, and recent anonymous visitors
    const custs = db.all("SELECT c.id, c.name_enc, MAX(v.last_seen) last FROM customers c JOIN visitors v ON v.customer_id=c.id WHERE c.status='active' GROUP BY c.id ORDER BY last DESC LIMIT 15").map((c) => ({ customer_id: pid(c.id), name: mask ? C.maskName(C.decrypt(c.name_enc)) : C.decrypt(c.name_enc), last_seen: c.last }));
    const vis = db.all('SELECT id, last_seen, visit_count, pageviews, country FROM visitors WHERE consent_analytics=1 ORDER BY last_seen DESC LIMIT 15').map((v) => ({ visitor_id: v.id, short: v.id.slice(0, 8), last_seen: v.last_seen, visits: v.visit_count, pageviews: v.pageviews, country: v.country, identified: false }));
    return res.json({ suggestions: { customers: custs, visitors: vis } });
  }
  let subject;
  if (customerId) {
    const row = db.get('SELECT * FROM customers WHERE id=?', customerId);
    if (!row) return res.json({ error: 'No customer matched that search' });
    const d = crm.decrypt(row, { mask }); if (!mask) A.audit(req.admin, 'view_customer_journey', pid(customerId));
    subject = { type: 'customer', customer_id: d.customer_id, name: d.name, email: d.email, devices: db.get('SELECT COUNT(*) n FROM visitors WHERE customer_id=?', customerId).n, segments: db.all("SELECT segment FROM segment_members WHERE person_type='c' AND person_id=?", String(customerId)).map((x) => x.segment) };
  } else {
    const v = db.get('SELECT * FROM visitors WHERE id=?', visitorId);
    if (!v) return res.json({ error: 'No visitor matched that search' });
    subject = { type: 'visitor', visitor_id: v.id, visits: v.visit_count, first_seen: v.first_seen, identified: v.customer_id ? pid(v.customer_id) : null, segments: db.all("SELECT segment FROM segment_members WHERE person_type='v' AND person_id=?", v.id).map((x) => x.segment) };
  }
  res.json({ subject, timeline: journeyFor({ customerId, visitorId, mask }) });
}));

// ---------- 5. Customers ----------
const CUST_SELECT = `SELECT c.*,
  (SELECT COUNT(*) FROM orders o WHERE o.customer_id=c.id AND o.status NOT IN ('cancelled','awaiting_payment')) orders,
  (SELECT COALESCE(SUM(total),0) FROM orders o WHERE o.customer_id=c.id AND o.status NOT IN ('cancelled','awaiting_payment')) spent,
  (SELECT COALESCE(SUM(visit_count),0) FROM visitors v WHERE v.customer_id=c.id) visits,
  (SELECT MAX(last_seen) FROM visitors v WHERE v.customer_id=c.id) last_visit,
  (SELECT MIN(first_seen) FROM visitors v WHERE v.customer_id=c.id) first_visit,
  (SELECT COALESCE(SUM(total_active_ms),0) FROM visitors v WHERE v.customer_id=c.id) active_ms,
  (SELECT group_concat(segment) FROM segment_members m WHERE m.person_type='c' AND m.person_id=CAST(c.id AS TEXT)) segs
  FROM customers c`;
function customersQuery(req) {
  const w = ["c.status='active'"], p = [], q = String(req.query.q || '').trim();
  if (q) {
    if (C.isEmail(C.normEmail(q))) { w.push('c.email_hash=?'); p.push(C.blind(C.normEmail(q))); }
    else if (/^\+?\d{7,15}$/.test(C.normPhone(q))) { w.push('c.phone_hash=?'); p.push(C.blind(C.normPhone(q))); }
    else if (crm.parseId(q)) { w.push('c.id=?'); p.push(crm.parseId(q)); }
    else w.push('0'); // names/emails are encrypted: exact-match search only
  }
  if (req.query.segment) { w.push("c.id IN (SELECT CAST(person_id AS INTEGER) FROM segment_members WHERE person_type='c' AND segment=?)"); p.push(req.query.segment); }
  if (['email', 'sms', 'whatsapp', 'ads'].includes(req.query.consent)) w.push(`c.consent_${req.query.consent}=1`);
  if (req.query.channel) { w.push('c.acq_channel=?'); p.push(req.query.channel); }
  const sort = { spent: 'spent DESC', orders: 'orders DESC', last_visit: 'last_visit DESC', created: 'c.created_at DESC' }[req.query.sort] || 'c.created_at DESC';
  return { where: w.join(' AND '), p, sort };
}
const custRow = (c, mask) => { const d = crm.decrypt(c, { mask }); return { customer_id: d.customer_id, name: d.name, email: d.email, phone: d.phone, orders: c.orders, total_spent: +c.spent.toFixed(2), aov: c.orders ? +(c.spent / c.orders).toFixed(2) : 0, visits: c.visits, total_browsing_min: Math.round(c.active_ms / 60000), first_visit: c.first_visit, last_visit: c.last_visit, acquisition_source: [c.acq_source, c.acq_medium].filter(Boolean).join(' / ') || 'unknown', acquisition_channel: c.acq_channel || 'unknown', campaign: c.acq_campaign || '', marketing_consent: ['email', 'sms', 'whatsapp', 'ads'].filter((k) => c['consent_' + k]).join(' + ') || 'none', segments: c.segs || '', interest_score: +scoring.score('c', c.id).toFixed(1), created_at: c.created_at }; };
r.get('/customers', ...[A.requirePerm('customers.read_pii')], h((req, res) => {
  const { where, p, sort } = customersQuery(req), pg = page(req), mask = maskPII(req);
  if (req.query.format === 'csv') return sendCsv(req, res, db.all(`${CUST_SELECT} WHERE ${where} ORDER BY ${sort} LIMIT 50000`, ...p).map((c) => custRow(c, false)), ['customer_id', 'name', 'email', 'phone', 'orders', 'total_spent', 'aov', 'visits', 'total_browsing_min', 'first_visit', 'last_visit', 'acquisition_source', 'acquisition_channel', 'campaign', 'marketing_consent', 'segments', 'interest_score', 'created_at'], 'customers', { pii: true });
  const total = db.get(`SELECT COUNT(*) n FROM customers c WHERE ${where}`, ...p).n;
  res.json({ total, page: pg.page, limit: pg.limit, rows: db.all(`${CUST_SELECT} WHERE ${where} ORDER BY ${sort} LIMIT ? OFFSET ?`, ...p, pg.limit, pg.offset).map((c) => custRow(c, mask)) });
}));
r.get('/customers/:id', ...[A.requirePerm('customers.read_pii')], h((req, res) => {
  const id = crm.parseId(req.params.id), mask = maskPII(req);
  const prof = id && crm.profile(id, { mask });
  if (!prof || prof.status !== 'active') return res.status(404).json({ error: 'Customer not found' });
  A.audit(req.admin, 'view_customer', prof.customer_id);
  res.json(prof);
}));

// ---------- 6. Funnel ----------
r.get('/funnel', ...read, h((req, res) => {
  const R = range(req), w = ['started_at BETWEEN ? AND ?'], p = [R.from, R.to];
  if (req.query.device) { w.push('device_type=?'); p.push(req.query.device); }
  if (req.query.channel) { w.push('channel=?'); p.push(req.query.channel); }
  const sess = db.all(`SELECT id, channel, device_type, pageviews FROM sessions WHERE ${w.join(' AND ')}`, ...p);
  const ids = new Map(sess.map((s) => [s.id, s]));
  const times = new Map();
  for (const e of db.all(`SELECT e.session_id sid, e.name, MIN(e.ts) t FROM events e JOIN sessions s ON s.id=e.session_id WHERE ${w.map((x) => 's.' + x).join(' AND ')} AND e.name IN ('view_item','add_to_cart','begin_checkout','purchase') GROUP BY e.session_id, e.name`, ...p)) { if (!times.has(e.sid)) times.set(e.sid, {}); times.get(e.sid)[e.name] = e.t; }
  const stages = [['Sessions', null], ['Viewed a product', 'view_item'], ['Added to cart', 'add_to_cart'], ['Started checkout', 'begin_checkout'], ['Purchased', 'purchase']];
  const reached = stages.map(() => ({ n: 0, byChannel: {}, byDevice: {} }));
  for (const s of sess) {
    const t = times.get(s.id) || {}; let last = -Infinity, ok = true;
    stages.forEach(([, ev], i) => {
      if (!ok) return;
      if (ev) { if (t[ev] === undefined || t[ev] < last - 1000) { ok = false; return; } last = Math.max(last, t[ev]); }
      reached[i].n++; reached[i].byChannel[s.channel] = (reached[i].byChannel[s.channel] || 0) + 1; reached[i].byDevice[s.device_type] = (reached[i].byDevice[s.device_type] || 0) + 1;
    });
  }
  const top = reached[0].n;
  const rows = stages.map(([label], i) => ({ stage: label, sessions: reached[i].n, pct_of_sessions: pct(reached[i].n, top), step_conversion: i ? pct(reached[i].n, reached[i - 1].n) : 100, dropped: i ? reached[i - 1].n - reached[i].n : 0 }));
  const channels = Object.keys(reached[0].byChannel).map((c) => ({ channel: c, sessions: reached[0].byChannel[c], cart: reached[2].byChannel[c] || 0, checkout: reached[3].byChannel[c] || 0, purchased: reached[4].byChannel[c] || 0, conversion: pct(reached[4].byChannel[c] || 0, reached[0].byChannel[c]) })).sort((a, b) => b.sessions - a.sessions);
  const devices = Object.keys(reached[0].byDevice).map((c) => ({ device: c, sessions: reached[0].byDevice[c], cart: reached[2].byDevice[c] || 0, checkout: reached[3].byDevice[c] || 0, purchased: reached[4].byDevice[c] || 0, conversion: pct(reached[4].byDevice[c] || 0, reached[0].byDevice[c]) }));
  const carts = db.get("SELECT COUNT(*) n, SUM(CASE WHEN status='abandoned' THEN 1 ELSE 0 END) ab FROM carts WHERE created_at BETWEEN ? AND ? AND EXISTS(SELECT 1 FROM cart_items i WHERE i.cart_id=carts.id) ", R.from, R.to);
  const ck = db.get("SELECT COUNT(*) n, SUM(CASE WHEN status='abandoned' THEN 1 ELSE 0 END) ab FROM checkouts WHERE started_at BETWEEN ? AND ?", R.from, R.to);
  res.json({ range: { from: R.fromStr, to: R.toStr }, stages: rows, channels, devices, cart_abandonment_rate: pct(carts.ab || 0, carts.n), checkout_abandonment_rate: pct(ck.ab || 0, ck.n), carts_created: carts.n, checkouts_started: ck.n });
}));

// ---------- 7. Heatmaps ----------
r.get('/heatmap/pages', ...read, h((req, res) => {
  const R = range(req);
  res.json(db.all(`SELECT p.path, COUNT(*) views, (SELECT COUNT(*) FROM clicks c WHERE c.path=p.path AND c.ts BETWEEN ? AND ?) clicks, ROUND(AVG(p.max_scroll)) avg_scroll FROM pageviews p WHERE p.ts BETWEEN ? AND ? GROUP BY p.path ORDER BY views DESC LIMIT 100`, R.from, R.to, R.from, R.to));
}));
r.get('/heatmap', ...read, h((req, res) => {
  const R = range(req), path = String(req.query.path || '/'), vp = ['d', 't', 'm'].includes(req.query.vp) ? req.query.vp : 'd';
  const views = db.get('SELECT COUNT(*) n, AVG(doc_h) h FROM pageviews WHERE path=? AND vp=? AND ts BETWEEN ? AND ?', path, vp, R.from, R.to);
  const docH = Math.round(db.get('SELECT AVG(doc_h) h FROM (SELECT doc_h FROM clicks WHERE path=? AND vp=? AND ts BETWEEN ? AND ? AND doc_h>0 ORDER BY ts DESC LIMIT 500)', path, vp, R.from, R.to).h || views.h || 1600);
  const clicks = db.all('SELECT ROUND(x_pct/2.0)*2 x, (y_px/24)*24 y, COUNT(*) n FROM clicks WHERE path=? AND vp=? AND ts BETWEEN ? AND ? GROUP BY x, y', path, vp, R.from, R.to);
  const top = db.all('SELECT selector, label, COUNT(*) n, SUM(rage) rage FROM clicks WHERE path=? AND vp=? AND ts BETWEEN ? AND ? GROUP BY selector ORDER BY n DESC LIMIT 15', path, vp, R.from, R.to);
  const scroll = Array.from({ length: 20 }, (_, i) => { const d = i * 5; return { depth: d, pct: pct(db.get('SELECT COUNT(*) n FROM pageviews WHERE path=? AND vp=? AND ts BETWEEN ? AND ? AND max_scroll>=?', path, vp, R.from, R.to, d).n, views.n) }; });
  const days = new Date(R.from + R.off).toISOString().slice(0, 10), daye = new Date(R.to + R.off).toISOString().slice(0, 10);
  const att = Array(20).fill(0); for (const a of db.all('SELECT band, SUM(ms) ms FROM attention WHERE path=? AND vp=? AND day BETWEEN ? AND ? GROUP BY band', path, vp, days, daye)) att[a.band] = a.ms;
  res.json({ path, vp, pageviews: views.n, clicks_total: clicks.reduce((a, c) => a + c.n, 0), doc_height: docH, clicks, top_elements: top, scroll, attention: att.map((ms, i) => ({ band: i, seconds: Math.round(ms / 1000) })), rage_clicks: top.reduce((a, t) => a + (t.rage || 0), 0) });
}));

// ---------- 8. Session recordings ----------
r.get('/recordings', ...[A.requirePerm('recordings.view')], h((req, res) => {
  const R = range(req), pg = page(req), mask = maskPII(req);
  const rows = db.all(`SELECT r.*, s.channel, s.country, s.customer_id, s.pageviews, s.converted FROM recordings r LEFT JOIN sessions s ON s.id=r.session_id WHERE r.started_at BETWEEN ? AND ? ${req.query.converted === '1' ? 'AND s.converted=1' : ''} ORDER BY r.started_at DESC LIMIT ? OFFSET ?`, R.from, R.to, pg.limit, pg.offset);
  res.json({ total: db.get('SELECT COUNT(*) n FROM recordings WHERE started_at BETWEEN ? AND ?', R.from, R.to).n, rows: rows.map((x) => ({ id: x.id, session_id: x.session_id, visitor: x.visitor_id.slice(0, 8), started_at: x.started_at, duration_s: Math.round((x.last_chunk_at - x.started_at) / 1000), events: x.events, kb: Math.round(x.bytes / 1024), first_path: x.first_path, device: x.device_type, channel: x.channel, country: x.country, pageviews: x.pageviews, converted: !!x.converted, customer: x.customer_id ? (mask ? pid(x.customer_id) : pid(x.customer_id)) : null })) });
}));
r.get('/recordings/:id', ...[A.requirePerm('recordings.view')], h((req, res) => {
  const rec = db.get('SELECT * FROM recordings WHERE id=?', req.params.id);
  if (!rec) return res.status(404).json({ error: 'Not found' });
  A.audit(req.admin, 'view_recording', rec.id);
  const events = [];
  for (const c of db.all('SELECT data FROM recording_chunks WHERE recording_id=? ORDER BY seq', rec.id)) events.push(...JSON.parse(zlib.gunzipSync(c.data).toString()));
  events.sort((a, b) => a.timestamp - b.timestamp);
  res.json({ id: rec.id, events });
}));
r.delete('/recordings/:id', ...[A.requirePerm('privacy.manage')], h((req, res) => {
  db.run('DELETE FROM recording_chunks WHERE recording_id=?', req.params.id); db.run('DELETE FROM recordings WHERE id=?', req.params.id);
  A.audit(req.admin, 'delete_recording', req.params.id); res.json({ ok: true });
}));

// ---------- 9. Abandoned carts ----------
r.get('/carts', ...read, h((req, res) => {
  const R = range(req), mask = maskPII(req), status = ['abandoned', 'open', 'converted'].includes(req.query.status) ? req.query.status : 'abandoned';
  const rows = db.all(`SELECT * FROM carts WHERE status=? AND updated_at BETWEEN ? AND ? AND EXISTS(SELECT 1 FROM cart_items i WHERE i.cart_id=carts.id) ORDER BY updated_at DESC LIMIT 500`, status, R.from, R.to).map((c) => {
    const items = db.all('SELECT i.product_id, p.name, i.qty, i.price FROM cart_items i LEFT JOIN products p ON p.id=i.product_id WHERE i.cart_id=?', c.id);
    const cust = c.customer_id ? db.get('SELECT * FROM customers WHERE id=?', c.customer_id) : null;
    const d = cust ? crm.decrypt(cust, { mask }) : null;
    return { cart_id: c.id.slice(0, 10), full_id: c.id, customer_id: d?.customer_id || null, customer: d ? d.name : 'Anonymous', email: d ? d.email : '', items: items.map((i) => `${i.qty}× ${i.name}`).join(', '), value: items.reduce((a, i) => a + i.qty * i.price, 0), updated_at: c.updated_at, abandoned_at: c.abandoned_at, reminders_sent: c.reminders_sent, contactable: d ? ['email', 'sms', 'whatsapp'].filter((k) => cust['consent_' + k]).join('+') || 'no consent' : 'unidentified', recovered: !!c.recovered_after_reminder };
  });
  const checkouts = db.all(`SELECT k.*, (SELECT name FROM products WHERE id=(SELECT product_id FROM cart_items WHERE cart_id=k.cart_id LIMIT 1)) first_item FROM checkouts k WHERE k.status='abandoned' AND k.started_at BETWEEN ? AND ? ORDER BY k.updated_at DESC LIMIT 200`, R.from, R.to).map((k) => ({ checkout_id: k.id, customer_id: k.customer_id ? pid(k.customer_id) : null, step: k.step, value: k.value, started_at: k.started_at, abandoned_at: k.abandoned_at, first_item: k.first_item }));
  const sum = db.get(`SELECT COUNT(*) n FROM carts WHERE status='abandoned' AND updated_at BETWEEN ? AND ?`, R.from, R.to);
  const aval = db.get(`SELECT COALESCE(SUM(i.qty*i.price),0) v FROM carts c JOIN cart_items i ON i.cart_id=c.id WHERE c.status='abandoned' AND c.updated_at BETWEEN ? AND ?`, R.from, R.to).v;
  const rec = db.get("SELECT COUNT(*) n, COALESCE(SUM(total),0) rev FROM orders WHERE via_reminder=1 AND created_at BETWEEN ? AND ?", R.from, R.to);
  if (req.query.format === 'csv') return sendCsv(req, res, rows, ['cart_id', 'customer_id', 'customer', 'email', 'items', 'value', 'updated_at', 'abandoned_at', 'reminders_sent', 'contactable', 'recovered'], 'abandoned-carts', { pii: !mask });
  res.json({ status, summary: { abandoned_carts: sum.n, abandoned_value: aval, recovered_orders: rec.n, recovered_revenue: rec.rev, abandoned_checkouts: checkouts.length }, rows, checkouts });
}));
r.post('/carts/:id/remind', ...[A.requirePerm('campaigns.manage')], h((req, res) => {
  const cart = db.get('SELECT * FROM carts WHERE id=?', req.params.id);
  if (!cart || !cart.customer_id) return res.status(400).json({ error: 'Cart is not linked to an identified customer' });
  const n = require('../services/automation').queueCartReminders({ onlyCart: cart.id, force: true });
  A.audit(req.admin, 'cart_remind', cart.id);
  res.json({ queued: n, note: n ? 'Reminder queued (sent only through channels the customer opted in to).' : 'Nothing queued: no opted-in channel, or all reminders already sent.' });
}));

// ---------- 10. Traffic sources ----------
const DIMS = { channel: 's.channel', source_medium: "s.source || ' / ' || s.medium", source: 's.source', medium: 's.medium', campaign: "COALESCE(s.campaign,'(none)')", referrer: "COALESCE(s.referrer_host,'(none)')", landing: 's.entry_path', country: "COALESCE(s.country,'Unknown')", device: 's.device_type', term: "COALESCE(s.term,'(none)')", content: "COALESCE(s.content,'(none)')" };
r.get('/sources', ...read, h((req, res) => {
  const R = range(req), dim = DIMS[req.query.dim] ? req.query.dim : 'channel';
  const rows = db.all(`SELECT ${DIMS[dim]} name, COUNT(*) sessions, COUNT(DISTINCT s.visitor_id) visitors, SUM(s.is_new_visitor) new_visitors, SUM(s.engaged) engaged, ROUND(AVG(s.active_ms)/1000.0) avg_active_s, SUM(s.converted) conversions, COALESCE(SUM(o.total),0) revenue
      FROM sessions s LEFT JOIN orders o ON o.session_id=s.id AND o.status NOT IN ('cancelled','awaiting_payment') WHERE s.started_at BETWEEN ? AND ? GROUP BY 1 ORDER BY sessions DESC LIMIT 200`, R.from, R.to)
    .map((x) => ({ ...x, engagement_rate: pct(x.engaged, x.sessions), conversion_rate: pct(x.conversions, x.sessions) }));
  const series = db.all(`SELECT ${R.bucket('s.started_at')} d, s.channel, COUNT(*) n FROM sessions s WHERE s.started_at BETWEEN ? AND ? GROUP BY d, s.channel ORDER BY d`, R.from, R.to);
  if (req.query.format === 'csv') return sendCsv(req, res, rows, ['name', 'sessions', 'visitors', 'new_visitors', 'engaged', 'engagement_rate', 'avg_active_s', 'conversions', 'conversion_rate', 'revenue'], 'traffic-' + dim);
  res.json({ dim, rows, series });
}));

// ---------- 11. Campaign performance ----------
r.get('/campaigns', ...read, h((req, res) => {
  const R = range(req), model = { first: 'ft', last: 'lt', lnd: 'lnd' }[req.query.model] || 'lnd';
  const orders = db.all(`SELECT ${model}_campaign campaign, ${model}_source source, ${model}_medium medium, COUNT(*) orders, SUM(total) revenue, COUNT(DISTINCT customer_id) buyers FROM orders WHERE created_at BETWEEN ? AND ? AND status NOT IN ('cancelled','awaiting_payment') AND ${model}_campaign IS NOT NULL GROUP BY 1,2,3`, R.from, R.to);
  const sess = db.all(`SELECT campaign, source, medium, COUNT(*) sessions, COUNT(DISTINCT visitor_id) visitors, SUM(is_new_visitor) new_visitors, SUM(engaged) engaged FROM sessions WHERE started_at BETWEEN ? AND ? AND campaign IS NOT NULL GROUP BY 1,2,3`, R.from, R.to);
  const days0 = new Date(R.from + R.off).toISOString().slice(0, 10), days1 = new Date(R.to + R.off).toISOString().slice(0, 10);
  const spend = db.all('SELECT campaign, source, medium, SUM(amount) amount FROM campaign_spend WHERE day BETWEEN ? AND ? GROUP BY 1,2,3', days0, days1);
  const key = (c, s, m) => [c, s, m].join('|'), map = new Map();
  const get = (c, s, m) => { const k = key(c, s, m); if (!map.has(k)) map.set(k, { campaign: c, source: s, medium: m, sessions: 0, visitors: 0, new_visitors: 0, engaged: 0, orders: 0, revenue: 0, buyers: 0, spend: 0 }); return map.get(k); };
  for (const x of sess) Object.assign(get(x.campaign, x.source, x.medium), { sessions: x.sessions, visitors: x.visitors, new_visitors: x.new_visitors, engaged: x.engaged });
  for (const x of orders) Object.assign(get(x.campaign, x.source, x.medium), { orders: x.orders, revenue: x.revenue, buyers: x.buyers });
  for (const x of spend) get(x.campaign, x.source, x.medium).spend = x.amount;
  const rows = [...map.values()].map((x) => ({ ...x, conversion_rate: pct(x.orders, x.sessions), aov: x.orders ? +(x.revenue / x.orders).toFixed(2) : 0, roas: x.spend ? +(x.revenue / x.spend).toFixed(2) : null, cpa: x.spend && x.orders ? +(x.spend / x.orders).toFixed(2) : null, engagement_rate: pct(x.engaged, x.sessions) })).sort((a, b) => b.revenue - a.revenue || b.sessions - a.sessions);
  const unattributed = db.get(`SELECT COUNT(*) n, COALESCE(SUM(total),0) r FROM orders WHERE created_at BETWEEN ? AND ? AND status NOT IN ('cancelled','awaiting_payment') AND ${model}_campaign IS NULL`, R.from, R.to);
  if (req.query.format === 'csv') return sendCsv(req, res, rows, ['campaign', 'source', 'medium', 'sessions', 'visitors', 'new_visitors', 'engagement_rate', 'orders', 'revenue', 'aov', 'conversion_rate', 'spend', 'roas', 'cpa'], 'campaign-performance');
  res.json({ model: req.query.model || 'lnd', rows, unattributed: { orders: unattributed.n, revenue: unattributed.r }, spend: db.all('SELECT * FROM campaign_spend ORDER BY day DESC LIMIT 100') });
}));
r.post('/campaigns/spend', ...[A.requirePerm('campaigns.manage')], express.json(), h((req, res) => {
  const b = req.body || {};
  if (!b.campaign || !/^\d{4}-\d\d-\d\d$/.test(b.day || '') || !(+b.amount >= 0)) return res.status(400).json({ error: 'campaign, day (YYYY-MM-DD) and amount are required' });
  db.run('INSERT INTO campaign_spend(campaign,source,medium,day,amount) VALUES(?,?,?,?,?)', String(b.campaign).slice(0, 120), String(b.source || '').slice(0, 60), String(b.medium || '').slice(0, 60), b.day, +b.amount);
  A.audit(req.admin, 'add_spend', b.campaign); res.json({ ok: true });
}));
r.delete('/campaigns/spend/:id', ...[A.requirePerm('campaigns.manage')], h((req, res) => { db.run('DELETE FROM campaign_spend WHERE id=?', +req.params.id); res.json({ ok: true }); }));

// ---------- 12. Segments ----------
r.get('/segments', ...read, h((req, res) => res.json({ segments: segments.summary(), last_computed: db.get("SELECT last_run FROM job_runs WHERE name='segments'")?.last_run || null })));
r.post('/segments/recompute', ...[A.requirePerm('campaigns.manage')], h((req, res) => { segments.compute(); db.run("INSERT OR REPLACE INTO job_runs(name,last_run,last_status) VALUES('segments',?,'ok')", Date.now()); res.json({ segments: segments.summary() }); }));
r.get('/segments/:key/members', ...[A.requirePerm('customers.read_pii')], h((req, res) => {
  const key = req.params.key; if (!segments.SEGMENTS.find((s) => s[0] === key)) return res.status(404).json({ error: 'Unknown segment' });
  const mask = maskPII(req), pg = page(req);
  const rows = [];
  for (const m of db.all('SELECT * FROM segment_members WHERE segment=? ORDER BY since DESC LIMIT ? OFFSET ?', key, req.query.format === 'csv' ? 50000 : pg.limit, req.query.format === 'csv' ? 0 : pg.offset)) {
    if (m.person_type === 'c') { const c = db.get(`${CUST_SELECT} WHERE c.id=?`, +m.person_id); if (c) { const x = custRow(c, mask); rows.push({ type: 'customer', id: x.customer_id, name: x.name, email: x.email, phone: x.phone, orders: x.orders, total_spent: x.total_spent, visits: x.visits, last_seen: x.last_visit, interest_score: x.interest_score, in_segment_since: m.since, marketing_consent: x.marketing_consent }); } }
    else { const v = db.get('SELECT * FROM visitors WHERE id=?', m.person_id); if (v) rows.push({ type: 'anonymous visitor', id: v.id.slice(0, 10), name: '', email: '', phone: '', orders: 0, total_spent: 0, visits: v.visit_count, last_seen: v.last_seen, interest_score: +scoring.score('v', v.id).toFixed(1), in_segment_since: m.since, marketing_consent: 'n/a' }); }
  }
  if (req.query.format === 'csv') return sendCsv(req, res, rows, ['type', 'id', 'name', 'email', 'phone', 'orders', 'total_spent', 'visits', 'last_seen', 'interest_score', 'in_segment_since', 'marketing_consent'], 'segment-' + key, { pii: true });
  res.json({ total: db.get('SELECT COUNT(*) n FROM segment_members WHERE segment=?', key).n, rows });
}));

module.exports = { router: r, h, range, page, maskPII, sendCsv, pct };
