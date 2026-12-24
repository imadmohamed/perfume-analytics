'use strict';
const db = require('../db');
const C = require('../crypto');
const S = require('./settings');
const crm = require('./crm');
const tracking = require('./tracking');

// Everything we hold about a customer, in a portable format (right of access / portability).
function exportCustomer(customerId) {
  const c = db.get('SELECT * FROM customers WHERE id=?', customerId);
  if (!c) return null;
  const vids = db.all('SELECT id FROM visitors WHERE customer_id=?', customerId).map((v) => v.id);
  const in_ = vids.length ? vids.map(() => '?').join(',') : "''";
  return {
    exported_at: new Date().toISOString(),
    profile: crm.decrypt(c),
    consents_history: db.all('SELECT ts, channel, granted, source, policy_version, text FROM customer_consents WHERE customer_id=? ORDER BY ts', customerId),
    feedback: db.all('SELECT order_pid order_id, product_id, name shown_name, rating, body text, status, created_at, (SELECT COUNT(*) FROM review_photos p WHERE p.review_id=reviews.id) pictures FROM reviews WHERE customer_id=?', customerId),
    orders: db.all('SELECT * FROM orders WHERE customer_id=?', customerId).map((o) => ({ id: o.public_id, created_at: o.created_at, status: o.status, total: o.total, currency: o.currency, payment_method: o.payment_method, shipping_name: C.decrypt(o.ship_name_enc), shipping_address: C.decrypt(o.ship_addr_enc), items: db.all('SELECT product_id, name, qty, price FROM order_items WHERE order_id=?', o.id) })),
    wishlist: db.all('SELECT product_id, added_at FROM wishlist WHERE customer_id=?', customerId),
    enquiries: db.all('SELECT ts, product_id, message_enc FROM enquiries WHERE customer_id=?', customerId).map((e) => ({ ts: e.ts, product_id: e.product_id, message: C.decrypt(e.message_enc) })),
    back_in_stock_requests: db.all('SELECT product_id, created_at, notified_at FROM back_in_stock WHERE customer_id=?', customerId),
    messages_sent: db.all('SELECT ts, channel, kind, subject, status FROM outbox WHERE customer_id=?', customerId),
    browsing: {
      linked_devices: vids.length,
      sessions: vids.length ? db.all(`SELECT id, started_at, active_ms, pageviews, entry_path, exit_path, source, medium, campaign, device_type, country, city FROM sessions WHERE visitor_id IN (${in_})`, ...vids) : [],
      events: db.all('SELECT ts, name, path, product_id, props FROM events WHERE customer_id=? ORDER BY ts', customerId),
      searches: vids.length ? db.all(`SELECT ts, query FROM search_queries WHERE visitor_id IN (${in_})`, ...vids) : [],
    },
    interest_profile: { families: require('./scoring').topAffinities('c', customerId, 'family', 20), notes: require('./scoring').topAffinities('c', customerId, 'note', 30) },
  };
}

// Erasure: personal data and linked browsing are deleted. Orders are kept ANONYMISED (tax / accounting obligation).
function deleteCustomer(customerId, { by = 'customer' } = {}) {
  const c = db.get('SELECT * FROM customers WHERE id=?', customerId);
  if (!c) return false;
  const vids = db.all('SELECT id FROM visitors WHERE customer_id=?', customerId).map((v) => v.id);
  const email = C.decrypt(c.email_enc);
  db.tx(() => {
    db.run('INSERT INTO dsr_requests(ts,customer_id,email_hash,type,status,completed_at,handled_by,note) VALUES(?,?,?,?,?,?,?,?)', Date.now(), customerId, c.email_hash, 'delete', 'completed', Date.now(), by, 'executed');
    db.run("UPDATE customers SET name_enc=NULL, email_enc=NULL, email_hash=NULL, phone_enc=NULL, phone_hash=NULL, password_hash=NULL, prefs=NULL, acq_source=NULL, acq_medium=NULL, acq_campaign=NULL, acq_channel=NULL, acq_landing=NULL, consent_email=0, consent_sms=0, consent_whatsapp=0, consent_ads=0, consent_profiling=0, unsub_token=NULL, status='deleted', deleted_at=? WHERE id=?", Date.now(), customerId);
    db.run('DELETE FROM customer_sessions WHERE customer_id=?', customerId);
    db.run('DELETE FROM customer_consents WHERE customer_id=?', customerId);
    db.run('UPDATE orders SET ship_name_enc=NULL, ship_addr_enc=NULL, ship_phone_enc=NULL, customer_id=NULL, visitor_id=NULL, session_id=NULL WHERE customer_id=?', customerId);
    db.run('DELETE FROM wishlist WHERE customer_id=?', customerId);
    db.run('DELETE FROM enquiries WHERE customer_id=?', customerId);
    require('./reviews').removeCustomer(customerId); // words, stars and pictures
    db.run('DELETE FROM back_in_stock WHERE customer_id=?', customerId);
    db.run('DELETE FROM outbox WHERE customer_id=?', customerId);
    db.run('DELETE FROM identity_links WHERE customer_id=?', customerId);
    db.run("DELETE FROM carts WHERE customer_id=?", customerId);
    db.run("DELETE FROM affinities WHERE owner_type='c' AND owner_id=?", String(customerId));
    db.run("DELETE FROM interest WHERE owner_type='c' AND owner_id=?", String(customerId));
    db.run("DELETE FROM segment_members WHERE person_type='c' AND person_id=?", String(customerId));
    db.run('UPDATE checkouts SET customer_id=NULL WHERE customer_id=?', customerId);
    db.run('UPDATE events SET customer_id=NULL WHERE customer_id=?', customerId);
  });
  for (const v of vids) tracking.forgetVisitor(v);   // linked browsing history goes too
  if (email) { db.run("INSERT OR REPLACE INTO suppressions(channel,address_hash,ts,reason) VALUES('email',?,?,'erasure')", C.blind(C.normEmail(email)), Date.now()); } // keep only a one-way hash so we never mail them again
  return true;
}

// Retention: run daily. All windows are configurable in Settings → Retention.
function purgeExpired() {
  const r = S.get('retention'), now = Date.now(), DAY = 86400000, out = {};
  const ev = now - r.events_days * DAY;
  out.events = db.run('DELETE FROM events WHERE ts<?', ev).changes;
  out.clicks = db.run('DELETE FROM clicks WHERE ts<?', ev).changes;
  out.pageviews = db.run('DELETE FROM pageviews WHERE ts<?', ev).changes;
  out.searches = db.run('DELETE FROM search_queries WHERE ts<?', ev).changes;
  out.attention = db.run('DELETE FROM attention WHERE day<?', new Date(ev).toISOString().slice(0, 10)).changes;
  out.sessions = db.run('DELETE FROM sessions WHERE last_activity<?', now - r.sessions_days * DAY).changes;
  out.visitors = db.run('DELETE FROM visitors WHERE last_seen<? AND customer_id IS NULL', now - r.sessions_days * DAY).changes;
  const rc = now - r.recordings_days * DAY;
  db.run('DELETE FROM recording_chunks WHERE recording_id IN (SELECT id FROM recordings WHERE started_at<?)', rc);
  out.recordings = db.run('DELETE FROM recordings WHERE started_at<?', rc).changes;
  out.outbox = db.run("DELETE FROM outbox WHERE ts<? AND status<>'queued'", now - r.outbox_days * DAY).changes;
  out.integration_queue = db.run("DELETE FROM integration_queue WHERE created_at<? AND status<>'pending'", now - 30 * DAY).changes;
  out.consent_log_trimmed = 0;
  out.audit = db.run('DELETE FROM audit_log WHERE ts<?', now - 730 * DAY).changes;
  // customers inactive beyond the retention period are erased
  const cut = now - r.inactive_customer_months * 30 * DAY;
  let erased = 0;
  for (const c of db.all("SELECT id FROM customers WHERE status='active' AND created_at<?", cut)) {
    const last = Math.max(db.get('SELECT COALESCE(MAX(last_seen),0) m FROM visitors WHERE customer_id=?', c.id).m, db.get('SELECT COALESCE(MAX(created_at),0) m FROM orders WHERE customer_id=?', c.id).m);
    if (last < cut) { deleteCustomer(c.id, { by: 'retention-policy' }); erased++; }
  }
  out.customers_erased = erased;
  return out;
}

module.exports = { exportCustomer, deleteCustomer, purgeExpired };
