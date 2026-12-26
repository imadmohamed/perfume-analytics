'use strict';
const express = require('express');
const fs = require('fs');
const path = require('path');
const cfg = require('../config');
const db = require('../db');
const C = require('../crypto');
const A = require('../auth');
const S = require('../services/settings');
const crm = require('../services/crm');
const automation = require('../services/automation');
const integrations = require('../services/integrations');
const privacy = require('../services/privacy');
const segments = require('../services/segments');
const { h, range, page, sendCsv, pct } = require('./admin');

const r = express.Router();
r.use(express.json({ limit: '200kb' }));
const P = A.requirePerm;

// ---------- Marketing automation ----------
r.get('/marketing/overview', P('analytics.read'), h((req, res) => {
  const R = range(req);
  const byKind = db.all('SELECT kind, channel, status, COUNT(*) n FROM outbox WHERE ts BETWEEN ? AND ? GROUP BY kind, channel, status', R.from, R.to);
  const rec = db.get("SELECT COUNT(*) n, COALESCE(SUM(total),0) rev FROM orders WHERE via_reminder=1 AND created_at BETWEEN ? AND ?", R.from, R.to);
  const optIn = db.get("SELECT COUNT(*) total, SUM(consent_email) email, SUM(consent_sms) sms, SUM(consent_whatsapp) whatsapp, SUM(consent_ads) ads, SUM(consent_profiling) profiling FROM customers WHERE status='active'");
  res.json({ by_kind: byKind, cart_recovery: { orders: rec.n, revenue: rec.rev }, opt_in: optIn, providers: { email: cfg.SMTP_URL ? 'smtp' : automation.mailReady() ? 'shop mailbox (order emails only)' : 'dry-run', sms: cfg.NOTIFYLK_USER_ID && cfg.NOTIFYLK_API_KEY && cfg.NOTIFYLK_SENDER_ID ? 'Notify.lk' : cfg.TEXTLK_API_TOKEN && cfg.TEXTLK_SENDER_ID ? 'Text.lk' : process.env.TWILIO_SID ? 'twilio' : 'dry-run', whatsapp: process.env.WHATSAPP_TOKEN ? 'whatsapp-cloud' : 'dry-run' }, automation: S.get('automation') });
}));
r.get('/marketing/templates', P('analytics.read'), h((req, res) => res.json(db.all('SELECT * FROM message_templates ORDER BY key'))));
r.put('/marketing/templates/:key', P('campaigns.manage'), h((req, res) => {
  if (!db.get('SELECT 1 x FROM message_templates WHERE key=?', req.params.key)) return res.status(404).json({ error: 'Unknown template' });
  db.run('UPDATE message_templates SET subject=?, body=?, updated_at=? WHERE key=?', String(req.body.subject || '').slice(0, 200), String(req.body.body || '').slice(0, 5000), Date.now(), req.params.key);
  A.audit(req.admin, 'edit_template', req.params.key); res.json({ ok: true });
}));
r.get('/marketing/campaigns', P('analytics.read'), h((req, res) => res.json(db.all('SELECT c.*, (SELECT COUNT(*) FROM outbox o WHERE o.campaign_id=c.id AND o.status IN (\'sent\',\'dry_run\')) delivered FROM campaigns c ORDER BY id DESC LIMIT 100'))));
r.post('/marketing/campaigns', P('campaigns.manage'), h((req, res) => {
  const b = req.body || {};
  if (!b.name || !b.body || !['email', 'sms', 'whatsapp'].includes(b.channel) || !segments.SEGMENTS.find((s) => s[0] === b.segment)) return res.status(400).json({ error: 'name, body, channel (email/sms/whatsapp) and a valid segment are required' });
  const id = db.run('INSERT INTO campaigns(name,channel,segment,subject,body,created_by,created_at) VALUES(?,?,?,?,?,?,?)', String(b.name).slice(0, 120), b.channel, b.segment, String(b.subject || '').slice(0, 200), String(b.body).slice(0, 5000), req.admin.email, Date.now()).lastInsertRowid;
  // preview: how many members are actually reachable
  const members = db.all("SELECT person_id FROM segment_members WHERE person_type='c' AND segment=?", b.segment);
  const reachable = members.filter((m) => automation.contactOf(db.get('SELECT * FROM customers WHERE id=?', +m.person_id), b.channel)).length;
  res.json({ id, segment_customers: members.length, reachable_with_consent: reachable, anonymous_excluded: db.get("SELECT COUNT(*) n FROM segment_members WHERE person_type='v' AND segment=?", b.segment).n });
}));
r.post('/marketing/campaigns/:id/send', P('campaigns.manage'), h((req, res) => {
  if (req.body?.confirm !== true) return res.status(400).json({ error: 'Send must be confirmed' });
  const out = automation.sendCampaign(+req.params.id, req.admin.email);
  A.audit(req.admin, 'send_campaign', String(req.params.id), out); res.json(out);
}));
r.get('/marketing/outbox', P('analytics.read'), h((req, res) => {
  const pg = page(req), w = ['1=1'], p = [];
  if (req.query.status) { w.push('o.status=?'); p.push(req.query.status); }
  if (req.query.kind) { w.push('o.kind=?'); p.push(req.query.kind); }
  const rows = db.all(`SELECT o.id, o.ts, o.customer_id, o.channel, o.kind, o.subject, o.status, o.sent_at, o.error, o.body FROM outbox o WHERE ${w.join(' AND ')} ORDER BY o.id DESC LIMIT ? OFFSET ?`, ...p, pg.limit, pg.offset);
  res.json({ total: db.get(`SELECT COUNT(*) n FROM outbox o WHERE ${w.join(' AND ')}`, ...p).n, rows: rows.map((x) => ({ ...x, customer_id: x.customer_id ? crm.publicId(x.customer_id) : null })) });
}));
// Retargeting audiences: hashed identifiers of customers who consented to ads (consent_ads) - for Meta / Google / TikTok custom-audience upload
const PLATFORMS = { meta: ['email', 'phone'], google: ['Email', 'Phone'], tiktok: ['EMAIL_SHA256', 'PHONE_SHA256'] };
r.get('/marketing/audiences', P('analytics.read'), h((req, res) => {
  const out = segments.SEGMENTS.map(([key, label]) => ({ key, label, eligible: db.get("SELECT COUNT(*) n FROM segment_members m JOIN customers c ON c.id=CAST(m.person_id AS INTEGER) WHERE m.person_type='c' AND m.segment=? AND c.status='active' AND c.consent_ads=1", key).n, total: db.get('SELECT COUNT(*) n FROM segment_members WHERE segment=?', key).n }));
  res.json({ platforms: Object.keys(PLATFORMS), segments: out, note: 'Only identified customers with the advertising-use consent are exported. Identifiers are SHA-256 hashed after normalisation. Anonymous visitors can only be retargeted through the platforms\' own consented pixels.' });
}));
r.get('/marketing/audiences/:platform/:segment', P('export.pii'), h((req, res) => {
  const cols = PLATFORMS[req.params.platform]; if (!cols) return res.status(404).json({ error: 'Unknown platform' });
  const rows = db.all("SELECT c.* FROM segment_members m JOIN customers c ON c.id=CAST(m.person_id AS INTEGER) WHERE m.person_type='c' AND m.segment=? AND c.status='active' AND c.consent_ads=1", req.params.segment).map((c) => {
    const em = C.decrypt(c.email_enc), ph = c.phone_enc ? C.decrypt(c.phone_enc) : '';
    return { [cols[0]]: em ? C.sha256(C.normEmail(em)) : '', [cols[1]]: ph ? C.sha256(C.normPhone(ph).replace('+', '')) : '' };
  });
  sendCsv(req, res, rows, cols, `audience-${req.params.platform}-${req.params.segment}`, { pii: true });
}));

// ---------- Settings ----------
r.get('/settings', P('settings.manage'), h((req, res) => res.json(S.forAdmin())));
r.put('/settings/:section', P('settings.manage'), h((req, res) => {
  const sec = req.params.section;
  if (!(sec in S.DEFAULTS)) return res.status(404).json({ error: 'Unknown section' });
  const val = typeof S.DEFAULTS[sec] === 'object' ? req.body : req.body?.v;
  if (typeof S.DEFAULTS[sec] === 'object' && (typeof val !== 'object' || Array.isArray(val))) return res.status(400).json({ error: 'Invalid settings payload' });
  if (sec === 'integrations') {
    const id = (re, k) => { if (val[k] && !re.test(val[k])) throw crm.httpErr(400, `Invalid ${k}`); };
    id(/^GTM-[A-Z0-9]+$/, 'gtm_id'); id(/^G-[A-Z0-9]+$/, 'ga4_id'); id(/^AW-\d+$/, 'google_ads_id'); id(/^\d{6,20}$/, 'meta_pixel_id'); id(/^[A-Z0-9]{8,30}$/, 'tiktok_pixel_id'); id(/^[a-z0-9]{6,20}$/, 'clarity_id');
  }
  if (sec === 'retention') for (const k of Object.keys(val)) if (!(+val[k] >= 1)) throw crm.httpErr(400, `Retention value for ${k} must be at least 1`);
  if (sec === 'order_alert') {
    const SA = require('../services/stockAlert'), bad = (val.emails || []).find((e) => !SA.EMAIL.test(String(e).trim()));
    if (bad !== undefined) throw crm.httpErr(400, `"${String(bad).slice(0, 60)}" is not an email address`);
    val.emails = SA.people(val.emails);
  }
  if (sec === 'stock_alert') {
    const SA = require('../services/stockAlert'), n = (v, d) => (v === undefined ? d : Number.isInteger(+v) && +v >= 0 && +v <= 50 ? +v : (() => { throw crm.httpErr(400, 'Use a whole number from 0 to 50'); })());
    val.alert_at = n(val.alert_at, S.get(sec).alert_at); val.low_tag_at = n(val.low_tag_at, S.get(sec).low_tag_at);
    const bad = (val.emails || []).find((e) => !SA.EMAIL.test(String(e).trim())); if (bad !== undefined) throw crm.httpErr(400, `"${String(bad).slice(0, 60)}" is not an email address`);
    if (val.emails) val.emails = SA.people(val.emails);
  }
  const before = JSON.stringify(S.forAdmin()[sec]);
  const out = S.set(sec, val);
  A.audit(req.admin, 'edit_settings', sec, { changed: before !== JSON.stringify(S.forAdmin()[sec]) });
  res.json(sec === 'integrations' ? S.forAdmin().integrations : out);
}));
r.get('/integrations/status', P('analytics.read'), h((req, res) => res.json(integrations.status())));
r.get('/order-alert', P('settings.manage'), h((req, res) => res.json({ ...S.get('order_alert'), mail_ready: automation.mailReady(), recent: require('../services/orderAlert').recent() })));
r.get('/stock-alert', P('settings.manage'), h((req, res) => res.json({ ...S.get('stock_alert'), mail_ready: automation.mailReady(), recent: require('../services/stockAlert').recent() })));
r.get('/integrations/queue', P('settings.manage'), h((req, res) => {
  const w = req.query.status ? 'WHERE status=?' : '', p = req.query.status ? [req.query.status] : [];
  res.json(db.all(`SELECT id, platform, event_name, event_id, status, attempts, last_error, created_at, sent_at, response FROM integration_queue ${w} ORDER BY id DESC LIMIT 100`, ...p));
}));
r.post('/integrations/test/:platform', P('settings.manage'), h(async (req, res) => {
  try { const out = await integrations.sendTest(req.params.platform); A.audit(req.admin, 'integration_test', req.params.platform, { ok: out.ok }); res.json(out); }
  catch (e) { res.status(400).json({ error: e.message }); }
}));
r.post('/integrations/flush', P('settings.manage'), h(async (req, res) => res.json({ processed: await integrations.flush() })));

// ---------- Privacy & data ----------
r.get('/privacy/overview', P('privacy.manage'), h((req, res) => {
  const v = db.get('SELECT COUNT(*) total, SUM(consent_analytics) analytics, SUM(consent_recording) recording, SUM(consent_marketing) marketing, SUM(consent_personalisation) personalisation FROM visitors');
  const latest = db.all('SELECT analytics, recording, marketing, personalisation, gpc FROM consent_log WHERE id IN (SELECT MAX(id) FROM consent_log GROUP BY consent_id)');
  const decided = latest.length;
  const dsr = db.all('SELECT * FROM dsr_requests ORDER BY ts DESC LIMIT 50').map((d) => ({ ...d, customer_id: d.customer_id ? crm.publicId(d.customer_id) : null, email_hash: undefined }));
  res.json({
    banner: { decisions: decided, accept_analytics: pct(latest.filter((x) => x.analytics).length, decided), accept_recording: pct(latest.filter((x) => x.recording).length, decided), accept_marketing: pct(latest.filter((x) => x.marketing).length, decided), accept_personalisation: pct(latest.filter((x) => x.personalisation).length, decided), gpc_signals: latest.filter((x) => x.gpc).length },
    visitors_with_consent: v, retention: S.get('retention'), dsr, last_purge: db.get("SELECT * FROM job_runs WHERE name='purge'"),
    storage: { events: db.get('SELECT COUNT(*) n FROM events').n, sessions: db.get('SELECT COUNT(*) n FROM sessions').n, recordings: db.get('SELECT COUNT(*) n FROM recordings').n, customers: db.get("SELECT COUNT(*) n FROM customers WHERE status='active'").n },
    encryption: 'AES-256-GCM field-level encryption for name, email, phone, address, enquiry text; HMAC-SHA256 blind indexes for lookup; scrypt password hashes; IP addresses are never stored.',
  });
}));
r.post('/privacy/dsr', P('privacy.manage'), h((req, res) => {
  const { type, email, customer_id, confirm } = req.body || {};
  const id = customer_id ? crm.parseId(customer_id) : db.get('SELECT id FROM customers WHERE email_hash=?', C.blind(C.normEmail(email)))?.id;
  const c = id && db.get("SELECT * FROM customers WHERE id=? AND status='active'", id);
  if (!c) return res.status(404).json({ error: 'No active customer matches' });
  if (type === 'export') {
    db.run('INSERT INTO dsr_requests(ts,customer_id,email_hash,type,status,completed_at,handled_by) VALUES(?,?,?,?,?,?,?)', Date.now(), c.id, c.email_hash, 'export', 'completed', Date.now(), req.admin.email);
    A.audit(req.admin, 'dsr_export', crm.publicId(c.id));
    return res.set('Content-Disposition', `attachment; filename="export-${crm.publicId(c.id)}.json"`).json(privacy.exportCustomer(c.id));
  }
  if (type === 'delete') {
    if (confirm !== true) return res.status(400).json({ error: 'Deletion is permanent and must be confirmed' });
    privacy.deleteCustomer(c.id, { by: req.admin.email }); A.audit(req.admin, 'dsr_delete', crm.publicId(c.id));
    return res.json({ ok: true, note: 'Personal data and linked browsing history erased. Orders retained in anonymised form.' });
  }
  res.status(400).json({ error: 'type must be export or delete' });
}));
r.post('/privacy/purge', P('privacy.manage'), h((req, res) => { const out = privacy.purgeExpired(); db.run("INSERT OR REPLACE INTO job_runs(name,last_run,last_status) VALUES('purge',?,?)", Date.now(), JSON.stringify(out)); A.audit(req.admin, 'purge_now', null, out); res.json(out); }));
r.get('/audit', P('privacy.manage'), h((req, res) => { const pg = page(req); res.json(db.all('SELECT * FROM audit_log ORDER BY id DESC LIMIT ? OFFSET ?', pg.limit, pg.offset)); }));

// ---------- Users & roles ----------
r.get('/users', P('users.manage'), h((req, res) => res.json({ roles: Object.keys(A.ROLES), users: db.all('SELECT id,email,name,role,active,last_login,created_at,phone_enc FROM admin_users ORDER BY id').map(({ phone_enc, ...u }) => ({ ...u, phone: maskedPhone(phone_enc) })) })));
r.post('/users', P('users.manage'), h((req, res) => {
  const b = req.body || {};
  if (!C.isEmail(C.normEmail(b.email)) || !A.ROLES[b.role] || String(b.password || '').length < 12) return res.status(400).json({ error: 'Valid email, role and a password of at least 12 characters are required' });
  if (db.get('SELECT 1 x FROM admin_users WHERE email=?', C.normEmail(b.email))) return res.status(409).json({ error: 'User already exists' });
  const ph = b.phone ? C.normPhone(b.phone) : ''; if (ph && !(ph.startsWith('+') && C.isPhone(ph))) return res.status(400).json({ error: 'Phone must include the country code, for example +94771234567' });
  db.run('INSERT INTO admin_users(email,name,password_hash,role,created_at,phone_enc) VALUES(?,?,?,?,?,?)', C.normEmail(b.email), String(b.name || '').slice(0, 80), C.hashPassword(b.password), b.role, Date.now(), ph ? C.encrypt(ph) : null);
  A.audit(req.admin, 'create_user', b.email, { role: b.role }); res.json({ ok: true });
}));
r.patch('/users/:id', P('users.manage'), h((req, res) => {
  const u = db.get('SELECT * FROM admin_users WHERE id=?', +req.params.id); if (!u) return res.status(404).json({ error: 'Not found' });
  const b = req.body || {};
  if (u.id === req.admin.id && (b.active === false || (b.role && b.role !== 'owner'))) return res.status(400).json({ error: 'You cannot demote or disable yourself' });
  if (b.phone !== undefined) { const ph = C.normPhone(b.phone); if (ph && !(ph.startsWith('+') && C.isPhone(ph))) return res.status(400).json({ error: 'Phone must include the country code, for example +94771234567' }); db.run('UPDATE admin_users SET phone_enc=? WHERE id=?', ph ? C.encrypt(ph) : null, u.id); db.run('DELETE FROM admin_otps WHERE user_id=?', u.id); }
  if (b.role && A.ROLES[b.role]) db.run('UPDATE admin_users SET role=? WHERE id=?', b.role, u.id);
  if (b.active !== undefined) { db.run('UPDATE admin_users SET active=? WHERE id=?', b.active ? 1 : 0, u.id); if (!b.active) db.run('DELETE FROM admin_sessions WHERE user_id=?', u.id); }
  if (b.password) { if (String(b.password).length < 12) return res.status(400).json({ error: 'Password must be at least 12 characters' }); db.run('UPDATE admin_users SET password_hash=? WHERE id=?', C.hashPassword(b.password), u.id); db.run('DELETE FROM admin_sessions WHERE user_id=?', u.id); }
  A.audit(req.admin, 'update_user', u.email, { role: b.role, active: b.active, password_changed: !!b.password, phone_changed: b.phone !== undefined }); res.json({ ok: true });
}));
const maskedPhone = (enc) => { const p = enc ? C.decrypt(enc) : ''; return p ? p.slice(0, 3) + ' ' + '•'.repeat(Math.max(3, p.length - 5)) + ' ' + p.slice(-2) : null; };
r.get('/me/security', h((req, res) => res.json({ phone: maskedPhone(db.get('SELECT phone_enc FROM admin_users WHERE id=?', req.admin.id).phone_enc) })));

// Self-service password change: password ONLY (never name, email, role or phone), confirmed by a one-time code SMS'd to the phone the owner registered.
const OTP_TTL = 5 * 60000, OTP_TRIES = 5, OTP_COOLDOWN = 60000, OTP_PER_HOUR = 3;
const otpHash = (uid, code) => C.blind('admin-otp|' + uid + '|' + code);
r.post('/me/password/otp', h(async (req, res) => {
  const u = db.get('SELECT * FROM admin_users WHERE id=?', req.admin.id);
  if (!u.phone_enc) return res.status(400).json({ error: 'No phone number is registered for your account. Ask the owner to add it.' });
  const now = Date.now(); let o = db.get('SELECT * FROM admin_otps WHERE user_id=?', u.id);
  if (o && now - o.last_sent < OTP_COOLDOWN) return res.status(429).json({ error: `Wait ${Math.ceil((OTP_COOLDOWN - (now - o.last_sent)) / 1000)} seconds before asking for another code` });
  const fresh = o && now - o.hour_start < 3600000;
  if (fresh && o.sends >= OTP_PER_HOUR) return res.status(429).json({ error: 'Too many codes requested. Try again in an hour.' });
  const code = String(require('crypto').randomInt(0, 1000000)).padStart(6, '0');
  let ok = false;
  try { ok = await automation.sendSms(C.decrypt(u.phone_enc), `Ceylon Dusk admin: your code to change your password is ${code}. It expires in 5 minutes. If this was not you, ignore it and tell the owner.`); } catch (e) { console.error('[otp-sms]', e.message); }
  if (!ok) return res.status(503).json({ error: 'The code could not be sent. SMS sending is not set up or failed. Ask the owner.' }); // never reveal the code on screen
  db.run('INSERT OR REPLACE INTO admin_otps(user_id,code_hash,expires_at,attempts,last_sent,hour_start,sends) VALUES(?,?,?,?,?,?,?)', u.id, otpHash(u.id, code), now + OTP_TTL, 0, now, fresh ? o.hour_start : now, (fresh ? o.sends : 0) + 1);
  A.audit(req.admin, 'password_otp_sent'); res.json({ ok: true, phone: maskedPhone(u.phone_enc), expires_in: OTP_TTL / 1000 });
}));
r.post('/me/password', h((req, res) => {
  const b = req.body || {}, u = db.get('SELECT * FROM admin_users WHERE id=?', req.admin.id), o = db.get('SELECT * FROM admin_otps WHERE user_id=?', u.id);
  const bad = (m) => res.status(400).json({ error: m });
  if (!o || o.expires_at < Date.now()) return bad('The code has expired. Ask for a new one.');
  if (o.attempts >= OTP_TRIES) { db.run('DELETE FROM admin_otps WHERE user_id=?', u.id); return bad('Too many wrong codes. Ask for a new one.'); }
  db.run('UPDATE admin_otps SET attempts=attempts+1 WHERE user_id=?', u.id);
  const given = Buffer.from(otpHash(u.id, String(b.otp || '').trim())), want = Buffer.from(o.code_hash);
  if (given.length !== want.length || !require('crypto').timingSafeEqual(given, want)) { A.audit(req.admin, 'password_otp_wrong'); return bad('The code is wrong'); }
  const next = String(b.next || '').trim();
  if (next.length < 12) return bad('New password must be at least 12 characters');
  if (C.verifyPassword(next, u.password_hash)) return bad('New password must be different from the current one');
  db.run('UPDATE admin_users SET password_hash=?, failed_logins=0, locked_until=0 WHERE id=?', C.hashPassword(next), u.id);
  db.run('DELETE FROM admin_otps WHERE user_id=?', u.id);
  db.run('DELETE FROM admin_sessions WHERE user_id=? AND token_hash<>?', u.id, C.hashToken(req.cookies?.[A.COOKIE] || '')); // other devices are signed out
  A.audit(req.admin, 'change_password'); res.json({ ok: true });
}));

// ---------- Products / inventory (read from analytics, write stock) ----------
r.get('/products', P('analytics.read'), h((req, res) => {
  const R = range(req), W = [R.from, R.to];
  const stat = (name) => Object.fromEntries(db.all('SELECT product_id p, COUNT(*) n FROM events WHERE name=? AND product_id IS NOT NULL AND ts BETWEEN ? AND ? GROUP BY product_id', name, ...W).map((x) => [x.p, x.n]));
  const views = stat('view_item'), atc = stat('add_to_cart'), wish = stat('add_to_wishlist');
  const sold = Object.fromEntries(db.all("SELECT i.product_id p, SUM(i.qty) q, SUM(i.qty*i.price) r FROM order_items i JOIN orders o ON o.id=i.order_id WHERE o.created_at BETWEEN ? AND ? AND o.status NOT IN ('cancelled','awaiting_payment') GROUP BY i.product_id", ...W).map((x) => [x.p, x]));
  const waiting = Object.fromEntries(db.all('SELECT product_id p, COUNT(*) n FROM back_in_stock WHERE notified_at IS NULL GROUP BY product_id').map((x) => [x.p, x.n]));
  const rows = db.all('SELECT * FROM products ORDER BY name').map((p) => ({ id: p.id, name: p.name, family: p.family, category: p.category, price: p.price, stock: p.stock, preorder: !!p.preorder, active: !!p.active, views: views[p.id] || 0, add_to_cart: atc[p.id] || 0, wishlist: wish[p.id] || 0, units_sold: sold[p.id]?.q || 0, revenue: sold[p.id]?.r || 0, view_to_cart: pct(atc[p.id] || 0, views[p.id] || 0), waiting_back_in_stock: waiting[p.id] || 0 }));
  if (req.query.format === 'csv') return sendCsv(req, res, rows, ['id', 'name', 'family', 'category', 'price', 'stock', 'views', 'add_to_cart', 'wishlist', 'units_sold', 'revenue', 'view_to_cart', 'waiting_back_in_stock'], 'products');
  res.json(rows);
}));
const list = (v) => (Array.isArray(v) ? v : String(v || '').split(',')).map((x) => String(x).trim()).filter(Boolean).slice(0, 12);
const slug = (t) => String(t || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50);
function productFields(b, cur = {}) {
  const f = {}, bad = (m) => { const e = new Error(m); e.status = 400; throw e; };
  const str = (k, max, req) => { if (b[k] === undefined) return cur[k]; const v = String(b[k]).trim().slice(0, max); if (req && !v) bad(`${k} is required`); return v; };
  f.name = str('name', 120, true); f.brand = str('brand', 80, true); f.category = str('category', 60); f.gender = str('gender', 20); f.family = str('family', 60);
  f.description = str('description', 1000); f.sku = str('sku', 60);
  const num = (k, min, max, dflt) => { if (b[k] === undefined || b[k] === '') return cur[k] ?? dflt; const n = Number(b[k]); if (!Number.isFinite(n) || n < min || n > max) bad(`${k} must be between ${min} and ${max}`); return n; };
  f.price = num('price', 0, 1e6); if (f.price === undefined) bad('price is required');
  f.stock = Math.round(num('stock', 0, 1e6, 0)); f.size_ml = Math.round(num('size_ml', 1, 5000, 50)); f.hue = Math.round(num('hue', 0, 360, 30));
  for (const k of ['top_notes', 'heart_notes', 'base_notes']) f[k] = b[k] === undefined ? cur[k] : JSON.stringify(list(b[k]));
  if (b.images !== undefined || b.image_url !== undefined) {
    const raw = b.images !== undefined ? (Array.isArray(b.images) ? b.images : String(b.images).split(/\r?\n/)) : [b.image_url];
    const imgs = raw.map((x) => require('../services/commerce').ownPath(String(x).trim())).filter(Boolean);
    if (imgs.length > 8) bad('You can add up to 8 pictures');
    for (const u of imgs) if (!/^https:\/\/[^\s"'<>]{4,500}$/.test(u) && !/^\/uploads\/[a-f0-9]{24}\.(jpg|png|webp)$/.test(u) && !/^\/brand\/products\/[a-z0-9-]{1,80}\.(jpg|png|webp)$/.test(u)) bad('Each picture must be an uploaded file or a link starting with https://');
    f.images = JSON.stringify(imgs); f.image_url = imgs[0] || null;
  } else { f.images = cur.images || null; f.image_url = cur.image_url || null; }
  f.preorder = b.preorder === undefined ? (cur.preorder ?? 0) : (b.preorder ? 1 : 0);
  f.active = b.active === undefined ? (cur.active ?? 1) : (b.active ? 1 : 0);
  return f;
}
r.get('/products/:id', P('inventory.manage'), h((req, res) => { const p = db.get('SELECT * FROM products WHERE id=?', req.params.id); if (!p) return res.status(404).json({ error: 'Not found' }); res.json({ ...p, images: (require('../services/commerce').galleryOf(p)).filter((u) => !u.startsWith('/img/')), top_notes: JSON.parse(p.top_notes || '[]').join(', '), heart_notes: JSON.parse(p.heart_notes || '[]').join(', '), base_notes: JSON.parse(p.base_notes || '[]').join(', ') }); }));
const UPLOADS = path.join(cfg.DATA_DIR, 'uploads'); fs.mkdirSync(UPLOADS, { recursive: true });
const sniff = (b) => (b.length > 12 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'jpg' : b.length > 12 && b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? 'png' : b.length > 12 && b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WEBP' ? 'webp' : null);
r.post('/uploads', P('inventory.manage'), express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: '5mb' }), h((req, res) => {
  const b = req.body;
  if (!Buffer.isBuffer(b) || !b.length) return res.status(400).json({ error: 'Send a JPG, PNG or WebP image (max 5 MB)' });
  const ext = sniff(b); if (!ext) return res.status(400).json({ error: 'That file is not a valid JPG, PNG or WebP image' });
  const name = require('crypto').randomBytes(12).toString('hex') + '.' + ext;
  fs.writeFileSync(path.join(UPLOADS, name), b, { flag: 'wx' });
  A.audit(req.admin, 'upload_image', name, { bytes: b.length }); res.json({ ok: true, url: '/uploads/' + name });
}));
r.post('/products', P('inventory.manage'), h((req, res) => {
  const f = productFields(req.body || {});
  let id = slug(req.body?.id || f.name); if (!id) return res.status(400).json({ error: 'Invalid name' });
  if (db.get('SELECT 1 x FROM products WHERE id=?', id)) { let n = 2; while (db.get('SELECT 1 x FROM products WHERE id=?', `${id}-${n}`)) n++; id = `${id}-${n}`; }
  db.run('INSERT INTO products(id,sku,name,brand,category,gender,family,top_notes,heart_notes,base_notes,price,currency,size_ml,stock,hue,description,active,created_at,image_url,images,preorder) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    id, f.sku || id.toUpperCase(), f.name, f.brand, f.category || 'Unisex', f.gender || 'Unisex', f.family || 'Woody', f.top_notes || '[]', f.heart_notes || '[]', f.base_notes || '[]', f.price, S.get('currency'), f.size_ml, f.stock, f.hue, f.description || '', f.active, Date.now(), f.image_url, f.images, f.preorder);
  A.audit(req.admin, 'create_product', id, { name: f.name, price: f.price, stock: f.stock }); res.json({ ok: true, id });
}));
r.delete('/products/:id', P('inventory.manage'), h((req, res) => {
  const p = db.get('SELECT * FROM products WHERE id=?', req.params.id); if (!p) return res.status(404).json({ error: 'Not found' });
  // past orders keep their own copy of name/price (order_items), and analytics events stay as history.
  // Only live references are removed so nobody can keep a deleted product in a bag, wishlist or restock list.
  const sold = db.get('SELECT COALESCE(SUM(qty),0) n FROM order_items WHERE product_id=?', p.id).n;
  db.run('DELETE FROM cart_items WHERE product_id=?', p.id);
  db.run('DELETE FROM wishlist WHERE product_id=?', p.id);
  db.run('DELETE FROM back_in_stock WHERE product_id=?', p.id);
  db.run('DELETE FROM products WHERE id=?', p.id);
  A.audit(req.admin, 'delete_product', p.id, { name: p.name, units_sold: sold }); res.json({ ok: true, kept_order_history: sold > 0 });
}));
r.put('/products/:id', P('inventory.manage'), h((req, res) => {
  const p = db.get('SELECT * FROM products WHERE id=?', req.params.id); if (!p) return res.status(404).json({ error: 'Not found' });
  const f = productFields(req.body || {}, p);
  db.run('UPDATE products SET sku=?,name=?,brand=?,category=?,gender=?,family=?,top_notes=?,heart_notes=?,base_notes=?,price=?,size_ml=?,stock=?,hue=?,description=?,active=?,image_url=?,images=?,preorder=? WHERE id=?',
    f.sku, f.name, f.brand, f.category, f.gender, f.family, f.top_notes, f.heart_notes, f.base_notes, f.price, f.size_ml, f.stock, f.hue, f.description, f.active, f.image_url, f.images, f.preorder, p.id);
  let notified = 0; if (p.stock <= 0 && f.stock > 0) notified = automation.onRestock(p.id);
  A.audit(req.admin, 'edit_product', p.id, { stock: f.stock, price: f.price }); res.json({ ok: true, back_in_stock_notifications_queued: notified });
}));

// ================= Orders =================
const ORDER_STATUS = ['confirmed', 'packed', 'shipped', 'out_for_delivery', 'delivered', 'cancelled'];
const sentOf = (pid, ch) => db.all("SELECT id, kind, status, error, sent_at FROM outbox WHERE channel=? AND kind LIKE 'order_%' AND ref=? ORDER BY id", ch, 'order:' + pid);
const smsOf = (pid) => sentOf(pid, 'sms'), mailOf = (pid) => sentOf(pid, 'email');
function orderRow(o) {
  const a = o.ship_addr_enc ? JSON.parse(C.decrypt(o.ship_addr_enc) || '{}') : {};
  return { order_id: o.public_id, created_at: o.created_at, status: o.status, final: o.status === 'cancelled' || (o.status === 'delivered' && !!o.final_at), subtotal: o.subtotal, shipping: o.shipping, total: o.total, currency: o.currency, payment_method: o.payment_method, payment_status: o.payment_status, payment_ref: o.payment_ref, preorder: !!o.preorder, due_by: o.preorder && (o.paid_at || o.payment_method === 'cod') && !['delivered', 'cancelled'].includes(o.status) ? (o.paid_at || o.created_at) + require('../services/commerce').PREORDER.max_days * 864e5 : null,
    name: o.ship_name_enc ? C.decrypt(o.ship_name_enc) : '', phone: o.ship_phone_enc ? C.decrypt(o.ship_phone_enc) : '', address: [a.line1, a.city, a.country].filter(Boolean).join(', '),
    customer_id: o.customer_id ? crm.publicId(o.customer_id) : null, items: db.all('SELECT product_id, name, qty, price FROM order_items WHERE order_id=?', o.id), sms: smsOf(o.public_id), mail: mailOf(o.public_id) };
}
// a slow mail server must not freeze the page: wait up to 8 seconds, the rest finishes by itself
const sendNow = () => Promise.race([automation.processOutbox(30), new Promise((ok) => setTimeout(ok, 8000).unref())]);
r.get('/orders', P('customers.read_pii'), h((req, res) => {
  const st = [...ORDER_STATUS, 'awaiting_payment'].includes(req.query.status) ? req.query.status : null;
  const counts = Object.fromEntries(db.all('SELECT status, COUNT(*) n FROM orders GROUP BY status').map((x) => [x.status, x.n]));
  res.json({ statuses: ORDER_STATUS, counts, sms_off: !S.get('customer_sms').enabled, rows: db.all('SELECT * FROM orders WHERE (? IS NULL OR status=?) ORDER BY id DESC LIMIT 200', st, st).map(orderRow) });
}));
r.put('/orders/:pid/status', P('inventory.manage'), h(async (req, res) => {
  const to = String(req.body?.status || ''); if (!ORDER_STATUS.includes(to)) return res.status(400).json({ error: 'Unknown status' });
  const out = db.tx(() => {
    const o = db.get('SELECT * FROM orders WHERE public_id=?', req.params.pid); if (!o) return { code: 404, error: 'Order not found' };
    if (o.status === to) return { ok: true, same: true };
    if (o.status === 'delivered' && o.final_at) return { code: 409, error: 'This order is delivered. Its status is final and cannot be changed.' };
    if (o.status === 'delivered' && to !== 'cancelled') return { code: 409, error: 'This order is already delivered. It can only be cancelled.' }; // delivered before the lock existed
    if (o.status === 'cancelled') return { code: 409, error: 'A cancelled order cannot be reopened. Ask the customer to order again.' };
    if (o.status === 'awaiting_payment' && to !== 'cancelled') return { code: 409, error: 'This card order is not paid yet. It becomes Confirmed by itself when PayHere reports the payment.' };
    db.run('UPDATE orders SET status=?, final_at=? WHERE id=?', to, to === 'delivered' ? Date.now() : null, o.id);
    if (to === 'cancelled') for (const i of db.all('SELECT product_id, qty FROM order_items WHERE order_id=? AND preorder=0', o.id)) db.run('UPDATE products SET stock=stock+? WHERE id=?', i.qty, i.product_id); // goods go back on the shelf
    A.audit(req.admin, 'order_status', o.public_id, { from: o.status, to }); return { ok: true };
  });
  if (out.code) return res.status(out.code).json({ error: out.error });
  if (!out.same) { try { if (automation.onOrderStatus(db.get('SELECT * FROM orders WHERE public_id=?', req.params.pid))) await sendNow(); } catch (e) { console.error('[order-status-message]', e.message); } }
  res.json({ ok: true, sms: smsOf(req.params.pid), mail: mailOf(req.params.pid) });
}));
r.post('/orders/:pid/resend-sms', P('inventory.manage'), h(async (req, res) => {
  const m = smsOf(req.params.pid).find((x) => x.id === +req.body?.id);
  if (!m) return res.status(404).json({ error: 'No SMS exists for this order' });
  if (!['failed', 'dry_run', 'skipped'].includes(m.status)) return res.status(409).json({ error: 'This SMS was already sent' });
  db.run("UPDATE outbox SET status='queued', error=NULL, scheduled_at=0 WHERE id=?", m.id);
  await automation.processOutbox(30); A.audit(req.admin, 'resend_order_sms', req.params.pid, { kind: m.kind }); res.json(smsOf(req.params.pid).find((x) => x.id === m.id));
}));
r.post('/orders/:pid/resend-mail', P('inventory.manage'), h(async (req, res) => {
  const find = () => mailOf(req.params.pid).find((x) => x.id === +req.body?.id), m = find();
  if (!m) return res.status(404).json({ error: 'No email exists for this order' });
  if (!automation.mailReady()) return res.status(409).json({ error: 'Email is not connected yet: SMTP_PASS is missing in Render' });
  if (!['failed', 'dry_run', 'skipped'].includes(m.status)) return res.status(409).json({ error: 'This email was already sent' });
  db.run("UPDATE outbox SET status='queued', error=NULL, scheduled_at=0 WHERE id=?", m.id);
  await automation.processOutbox(30); A.audit(req.admin, 'resend_order_mail', req.params.pid); res.json(find());
}));
// ---------- blog ----------
const blog = require('../services/blog');
const postOut = (p) => ({ ...p, products: blog.products(p), live: p.status === 'published' && p.publish_at <= Date.now(), words: p.body.split(/\s+/).length });
r.get('/posts', P('campaigns.manage'), h((req, res) => res.json({ rows: db.all('SELECT * FROM posts ORDER BY status DESC, COALESCE(publish_at, 9e15) DESC, id').map(postOut), products: db.all('SELECT id, name, brand FROM products WHERE active=1 ORDER BY name') })));
r.post('/posts/approve-all', P('campaigns.manage'), h((req, res) => { const n = blog.approveAll(); A.audit(req.admin, 'blog_approve_all', null, { n }); res.json({ ok: true, approved: n }); }));
r.post('/posts/preview', P('campaigns.manage'), h((req, res) => res.json({ html: blog.render(String(req.body?.body || '').slice(0, 40000), () => true) })));
r.post('/posts', P('campaigns.manage'), h((req, res) => { const id = blog.save(0, req.body || {}); A.audit(req.admin, 'blog_create', String(id)); res.json({ ok: true, id }); }));
r.put('/posts/:id', P('campaigns.manage'), h((req, res) => { blog.save(+req.params.id, req.body || {}); A.audit(req.admin, 'blog_edit', req.params.id); res.json({ ok: true }); }));
r.delete('/posts/:id', P('campaigns.manage'), h((req, res) => { db.run('DELETE FROM posts WHERE id=?', +req.params.id); A.audit(req.admin, 'blog_delete', req.params.id); res.json({ ok: true }); }));

// ---------- customer feedback ----------
const reviews = require('../services/reviews');
r.get('/reviews', P('customers.read_pii'), h((req, res) => {
  const st = ['pending', 'approved', 'rejected'].includes(req.query.status) ? req.query.status : null;
  res.json({ counts: Object.fromEntries(db.all('SELECT status, COUNT(*) n FROM reviews GROUP BY status').map((x) => [x.status, x.n])),
    rows: db.all("SELECT r.id, r.order_pid order_id, r.product_id, r.name, r.rating, r.body text, r.status, r.created_at, r.decided_by, COALESCE(p.name, r.product_id) product FROM reviews r LEFT JOIN products p ON p.id=r.product_id WHERE (? IS NULL OR r.status=?) ORDER BY r.status='pending' DESC, r.id DESC LIMIT 200", st, st).map((x) => ({ ...x, photos: reviews.photosOf(x.id) })) });
}));
r.get('/reviews/photo/:name', P('customers.read_pii'), (req, res) => { const f = reviews.photoFile(req.params.name, true); if (!f) return res.status(404).json({ error: 'Not found' }); res.set('Cache-Control', 'private, no-store').type('webp').sendFile(f, { dotfiles: 'allow' }); });
r.delete('/reviews/:id', P('inventory.manage'), h((req, res) => {
  if (!reviews.remove(+req.params.id)) return res.status(404).json({ error: 'Feedback not found' });
  A.audit(req.admin, 'review_deleted', String(+req.params.id)); res.json({ ok: true });
}));
r.delete('/reviews/:id/photo/:name', P('inventory.manage'), h((req, res) => {
  if (!reviews.photosOf(+req.params.id).includes(req.params.name)) return res.status(404).json({ error: 'Picture not found' });
  reviews.dropPhotos([req.params.name]); A.audit(req.admin, 'review_photo_deleted', String(+req.params.id)); res.json({ ok: true });
}));
r.put('/reviews/:id', P('inventory.manage'), h((req, res) => {
  const to = String(req.body?.status || ''); if (!['approved', 'rejected'].includes(to)) return res.status(400).json({ error: 'Unknown status' });
  if (!db.run('UPDATE reviews SET status=?, decided_at=?, decided_by=? WHERE id=?', to, Date.now(), req.admin.email, +req.params.id).changes) return res.status(404).json({ error: 'Feedback not found' });
  A.audit(req.admin, 'review_' + to, String(+req.params.id)); res.json({ ok: true });
}));
r.get('/sms/account', P('inventory.manage'), h(async (req, res) => { let a; if (!S.get('customer_sms').enabled) return res.json({ off: true }); try { a = await automation.smsAccount(); } catch (e) { a = { error: 'Could not reach the SMS provider' }; } res.json(a || {}); }));

r.post('/system/run-jobs', P('settings.manage'), h(async (req, res) => { await require('../jobs').tick({ force: true }); A.audit(req.admin, 'run_jobs'); res.json({ ok: true, jobs: db.all('SELECT * FROM job_runs') }); }));
r.get('/system', P('settings.manage'), h((req, res) => res.json({ jobs: db.all('SELECT * FROM job_runs'), db: { events: db.get('SELECT COUNT(*) n FROM events').n }, node: process.version })));

module.exports = r;
