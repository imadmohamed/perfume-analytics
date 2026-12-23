'use strict';
const db = require('../db');
const C = require('../crypto');
const cfg = require('../config');
const scoring = require('./scoring');
const S = require('./settings');

db.exec(`CREATE TABLE IF NOT EXISTS customer_consents (id INTEGER PRIMARY KEY, ts INTEGER, customer_id INTEGER, channel TEXT, granted INTEGER, source TEXT, policy_version TEXT, text TEXT);
CREATE INDEX IF NOT EXISTS ix_cc_customer ON customer_consents(customer_id);`);

const publicId = (id) => 'CUS-' + String(id).padStart(6, '0');
const parseId = (s) => { const m = /^CUS-?(\d+)$/i.exec(String(s || '')); return m ? +m[1] : (/^\d+$/.test(String(s)) ? +s : null); };

const CONSENT_CHANNELS = { email: 'consent_email', sms: 'consent_sms', whatsapp: 'consent_whatsapp', ads: 'consent_ads', profiling: 'consent_profiling' };
const CONSENT_TEXT = {
  email: 'I agree to receive marketing emails (offers, new arrivals, reminders).',
  sms: 'I agree to receive marketing SMS messages.',
  whatsapp: 'I agree to receive marketing messages on WhatsApp.',
  ads: 'I agree my hashed contact details may be used to show me relevant ads on Meta, Google and TikTok.',
  profiling: 'I agree my browsing activity may be linked to my profile to personalise my experience.',
};

function decrypt(row, { mask = false } = {}) {
  if (!row) return null;
  const name = C.decrypt(row.name_enc), email = C.decrypt(row.email_enc), phone = C.decrypt(row.phone_enc);
  return {
    id: row.id, customer_id: publicId(row.id),
    name: mask ? C.maskName(name) : name, email: mask ? C.maskEmail(email) : email, phone: mask ? C.maskPhone(phone) : phone,
    prefs: safe(row.prefs, {}), created_at: row.created_at, registered_via: row.registered_via, status: row.status,
    acquisition: { source: row.acq_source, medium: row.acq_medium, campaign: row.acq_campaign, channel: row.acq_channel, landing: row.acq_landing },
    consent: { email: !!row.consent_email, sms: !!row.consent_sms, whatsapp: !!row.consent_whatsapp, ads: !!row.consent_ads, profiling: !!row.consent_profiling, updated_at: row.consent_updated_at },
  };
}
const safe = (j, d) => { try { return JSON.parse(j) ?? d; } catch { return d; } };

function setConsents(customerId, consents = {}, source = 'account', { only = null } = {}) {
  const c = db.get('SELECT * FROM customers WHERE id=?', customerId);
  if (!c) return;
  const policy = S.get('consent').policy_version, now = Date.now();
  for (const [ch, col] of Object.entries(CONSENT_CHANNELS)) {
    if (!(ch in consents) || (only && !only.includes(ch))) continue;
    let v = consents[ch] ? 1 : 0;
    if ((ch === 'sms' || ch === 'whatsapp') && !c.phone_enc) v = 0; // needs a phone number
    if (c[col] === v) continue;
    db.run(`UPDATE customers SET ${col}=?, consent_updated_at=? WHERE id=?`, v, now, customerId);
    db.run('INSERT INTO customer_consents(ts,customer_id,channel,granted,source,policy_version,text) VALUES(?,?,?,?,?,?,?)', now, customerId, ch, v, source, policy, CONSENT_TEXT[ch]);
    if (v && ch === 'email') db.run("DELETE FROM suppressions WHERE channel='email' AND address_hash=?", c.email_hash);
    if (!v && ['email', 'sms', 'whatsapp'].includes(ch)) {
      // withdrawn: cancel queued marketing messages for that channel
      db.run("UPDATE outbox SET status='cancelled', error='consent withdrawn' WHERE customer_id=? AND channel=? AND status='queued'", customerId, ch);
    }
    if (ch === 'profiling' && !v) { // stop linking browsing to this profile
      for (const l of db.all('SELECT visitor_id FROM identity_links WHERE customer_id=?', customerId)) unlinkVisitor(l.visitor_id);
    }
  }
}

function create({ name, email, phone, password, prefs, consents, via }, linkVisitorId = null) {
  email = C.normEmail(email); phone = phone ? C.normPhone(phone) : '';
  if (!C.isEmail(email)) throw httpErr(400, 'A valid email address is required');
  if (phone && !C.isPhone(phone)) throw httpErr(400, 'Phone number looks invalid');
  if (!name || String(name).trim().length < 2) throw httpErr(400, 'Name is required');
  const eh = C.blind(email);
  let row = db.get('SELECT * FROM customers WHERE email_hash=?', eh);
  let created = false;
  if (row && row.status === 'deleted') row = null;
  if (!row) {
    if (password !== undefined && password !== null && String(password).length < 8) throw httpErr(400, 'Password must be at least 8 characters');
    const r = db.run(`INSERT INTO customers(name_enc,email_enc,email_hash,phone_enc,phone_hash,password_hash,prefs,created_at,registered_via,unsub_token) VALUES(?,?,?,?,?,?,?,?,?,?)`,
      C.encrypt(String(name).trim().slice(0, 100)), C.encrypt(email), eh, phone ? C.encrypt(phone) : null, phone ? C.blind(phone) : null,
      password ? C.hashPassword(password) : null, JSON.stringify(prefs || {}), Date.now(), via || 'checkout', C.token(18));
    row = db.get('SELECT * FROM customers WHERE id=?', r.lastInsertRowid);
    created = true;
  } else {
    if (phone && !row.phone_enc) db.run('UPDATE customers SET phone_enc=?, phone_hash=? WHERE id=?', C.encrypt(phone), C.blind(phone), row.id);
    if (password && !row.password_hash && String(password).length >= 8) db.run('UPDATE customers SET password_hash=? WHERE id=?', C.hashPassword(password), row.id);
  }
  if (consents) setConsents(row.id, consents, via || 'checkout');
  if (linkVisitorId) linkVisitor(linkVisitorId, row.id, via || 'checkout');
  return { customer: db.get('SELECT * FROM customers WHERE id=?', row.id), created };
}

// ---- Identity stitching: only when the visitor consented to analytics AND personalisation (profile linking).
function linkVisitor(visitorId, customerId, method) {
  const v = db.get('SELECT * FROM visitors WHERE id=?', visitorId);
  const c = db.get('SELECT * FROM customers WHERE id=?', customerId);
  if (!v || !c || c.status !== 'active') return { linked: false, reason: 'not_found' };
  if (!v.consent_analytics || !v.consent_personalisation) return { linked: false, reason: 'no_consent' };
  // The customer may have explicitly switched profile-linking off in their account: honour that.
  const lastP = db.get("SELECT granted, source FROM customer_consents WHERE customer_id=? AND channel='profiling' ORDER BY id DESC LIMIT 1", customerId);
  if (lastP && lastP.granted === 0 && lastP.source === 'account') return { linked: false, reason: 'customer_opted_out' };
  if (v.customer_id === customerId) return { linked: true, already: true };
  if (!c.consent_profiling) setConsents(customerId, { profiling: true }, 'cookie_banner');
  let merged = 0;
  db.tx(() => {
    const first = !db.get('SELECT 1 x FROM identity_links WHERE visitor_id=? AND customer_id=?', visitorId, customerId);
    db.run('UPDATE visitors SET customer_id=?, linked_at=? WHERE id=?', customerId, Date.now(), visitorId);
    db.run('UPDATE sessions SET customer_id=? WHERE visitor_id=? AND customer_id IS NULL', customerId, visitorId);
    merged = db.run('UPDATE events SET customer_id=? WHERE visitor_id=? AND customer_id IS NULL', customerId, visitorId).changes;
    db.run('UPDATE carts SET customer_id=? WHERE visitor_id=? AND customer_id IS NULL', customerId, visitorId);
    if (first) {
      scoring.mergeOwner('v', visitorId, 'c', customerId);
      db.run('INSERT INTO identity_links(visitor_id,customer_id,method,ts,events_merged) VALUES(?,?,?,?,?)', visitorId, customerId, method, Date.now(), merged);
      const sess = db.get('SELECT id FROM sessions WHERE visitor_id=? ORDER BY last_activity DESC LIMIT 1', visitorId);
      db.run('INSERT INTO events(event_id,ts,visitor_id,session_id,customer_id,name,props,origin) VALUES(?,?,?,?,?,?,?,?)', C.uuid(), Date.now(), visitorId, sess?.id || null, customerId, 'identify', JSON.stringify({ method }), 'server');
    }
    // Acquisition = earliest linked first touch
    if (!c.acq_first_seen || v.first_seen < c.acq_first_seen) {
      db.run('UPDATE customers SET acq_source=?, acq_medium=?, acq_campaign=?, acq_channel=?, acq_landing=?, acq_first_seen=? WHERE id=?', v.first_source, v.first_medium, v.first_campaign, v.first_channel, v.first_landing, v.first_seen, customerId);
    }
  });
  return { linked: true, merged };
}
function rebuildInterest(customerId) {
  db.run("DELETE FROM affinities WHERE owner_type='c' AND owner_id=?", String(customerId));
  db.run("DELETE FROM interest WHERE owner_type='c' AND owner_id=?", String(customerId));
  for (const v of db.all('SELECT id FROM visitors WHERE customer_id=?', customerId)) scoring.mergeOwner('v', v.id, 'c', customerId);
}
function unlinkVisitor(visitorId) {
  const v = db.get('SELECT customer_id FROM visitors WHERE id=?', visitorId);
  if (!v?.customer_id) return;
  const cid = v.customer_id;
  db.tx(() => {
    db.run('UPDATE visitors SET customer_id=NULL, linked_at=NULL WHERE id=?', visitorId);
    db.run('UPDATE sessions SET customer_id=NULL WHERE visitor_id=?', visitorId);
    db.run('UPDATE events SET customer_id=NULL WHERE visitor_id=?', visitorId);
    db.run('DELETE FROM identity_links WHERE visitor_id=?', visitorId);
    rebuildInterest(cid);
  });
}

// ---- Customer sessions (storefront)
const CUST_COOKIE = 'pa_cust';
function startSession(res, customerId) {
  const t = C.token();
  db.run('INSERT INTO customer_sessions(token_hash,customer_id,created_at,expires_at) VALUES(?,?,?,?)', C.hashToken(t), customerId, Date.now(), Date.now() + 30 * 86400000);
  res.cookie(CUST_COOKIE, t, { httpOnly: true, sameSite: 'lax', secure: cfg.SECURE_COOKIES, maxAge: 30 * 86400000, path: '/' });
}
function currentCustomer(req) {
  const t = req.cookies?.[CUST_COOKIE];
  if (!t) return null;
  const s = db.get('SELECT * FROM customer_sessions WHERE token_hash=?', C.hashToken(t));
  if (!s || s.expires_at < Date.now()) return null;
  const c = db.get("SELECT * FROM customers WHERE id=? AND status='active'", s.customer_id);
  return c || null;
}
function endSession(req, res) {
  const t = req.cookies?.[CUST_COOKIE];
  if (t) db.run('DELETE FROM customer_sessions WHERE token_hash=?', C.hashToken(t));
  res.clearCookie(CUST_COOKIE, { path: '/' });
}

// ---- Profile
function stats(customerId) {
  const cid = customerId;
  const vis = db.get('SELECT COUNT(*) visitors, COALESCE(SUM(visit_count),0) visits, MIN(first_seen) first_visit, MAX(last_seen) last_visit, COALESCE(SUM(total_active_ms),0) active_ms, COALESCE(SUM(pageviews),0) pageviews FROM visitors WHERE customer_id=?', cid);
  const ord = db.get("SELECT COUNT(*) orders, COALESCE(SUM(total),0) spent, MAX(created_at) last_order, MIN(created_at) first_order FROM orders WHERE customer_id=? AND status NOT IN ('cancelled','awaiting_payment')", cid);
  return { ...vis, ...ord, aov: ord.orders ? ord.spent / ord.orders : 0 };
}
function profile(customerId, { mask = false } = {}) {
  const row = db.get('SELECT * FROM customers WHERE id=?', customerId);
  if (!row) return null;
  const base = decrypt(row, { mask });
  const st = stats(customerId);
  const viewed = db.all(`SELECT e.product_id id, p.name, COUNT(*) views, MAX(e.ts) last_viewed FROM events e LEFT JOIN products p ON p.id=e.product_id WHERE e.customer_id=? AND e.name='view_item' AND e.product_id IS NOT NULL GROUP BY e.product_id ORDER BY views DESC, last_viewed DESC LIMIT 30`, customerId);
  const wish = db.all('SELECT w.product_id id, p.name, w.added_at FROM wishlist w LEFT JOIN products p ON p.id=w.product_id WHERE w.customer_id=? ORDER BY w.added_at DESC', customerId);
  const abandoned = db.all(`SELECT c.id cart_id, c.status, c.updated_at, c.reminders_sent, i.product_id id, p.name, i.qty, i.price FROM carts c JOIN cart_items i ON i.cart_id=c.id LEFT JOIN products p ON p.id=i.product_id WHERE c.customer_id=? AND c.status='abandoned'`, customerId);
  const orders = db.all("SELECT id, public_id, created_at, status, total, currency, payment_method, ft_channel, lt_channel, lnd_source, lnd_campaign FROM orders WHERE customer_id=? ORDER BY created_at DESC", customerId)
    .map((o) => ({ ...o, items: db.all('SELECT product_id, name, qty, price FROM order_items WHERE order_id=?', o.id) }));
  const camp = db.all(`SELECT lnd_source source, lnd_medium medium, lnd_campaign campaign, COUNT(*) orders, SUM(total) revenue FROM orders WHERE customer_id=? AND lnd_source IS NOT NULL GROUP BY 1,2,3`, customerId);
  const segs = db.all("SELECT segment FROM segment_members WHERE person_type='c' AND person_id=?", String(customerId)).map((r) => r.segment);
  return {
    ...base, stats: st, segments: segs,
    interest: { score: +scoring.score('c', customerId).toFixed(1), families: scoring.topAffinities('c', customerId, 'family'), notes: scoring.topAffinities('c', customerId, 'note', 8), categories: scoring.topAffinities('c', customerId, 'category'), brands: scoring.topAffinities('c', customerId, 'brand', 3) },
    viewed, wishlist: wish, abandoned_cart: abandoned, orders, campaign_attribution: camp,
    linked_devices: db.get('SELECT COUNT(*) n FROM visitors WHERE customer_id=?', customerId).n,
  };
}

function httpErr(status, message) { const e = new Error(message); e.status = status; return e; }

module.exports = { publicId, parseId, decrypt, create, setConsents, linkVisitor, unlinkVisitor, startSession, currentCustomer, endSession, stats, profile, httpErr, CONSENT_TEXT, CUST_COOKIE, rebuildInterest };
