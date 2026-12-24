'use strict';
// node:sqlite prints a notice that it is new. It is not a fault, so keep it out of the log; every other warning still shows.
const warn = process.emitWarning;
process.emitWarning = (w, ...a) => (/SQLite is an experimental feature/.test(String(w?.message || w)) ? undefined : warn.call(process, w, ...a));
const { DatabaseSync } = require('node:sqlite');
const { DB_FILE } = require('./config');

const raw = new DatabaseSync(DB_FILE);
raw.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = OFF; PRAGMA busy_timeout = 5000;');

const clean = (a) => a.map((v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v));
const cache = new Map();
function stmt(sql) {
  let s = cache.get(sql);
  if (!s) { s = raw.prepare(sql); cache.set(sql, s); }
  return s;
}
const db = {
  raw,
  run: (sql, ...p) => stmt(sql).run(...clean(p)),
  get: (sql, ...p) => stmt(sql).get(...clean(p)),
  all: (sql, ...p) => stmt(sql).all(...clean(p)),
  exec: (sql) => raw.exec(sql),
  _depth: 0,
  tx(fn) { // re-entrant: inner calls join the outer transaction
    if (db._depth > 0) return fn();
    raw.exec('BEGIN IMMEDIATE'); db._depth = 1;
    try { const r = fn(); raw.exec('COMMIT'); return r; }
    catch (e) { raw.exec('ROLLBACK'); throw e; }
    finally { db._depth = 0; }
  },
};

raw.exec(`
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT, updated_at INTEGER);

CREATE TABLE IF NOT EXISTS admin_users (
  id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT, password_hash TEXT NOT NULL,
  role TEXT NOT NULL, active INTEGER DEFAULT 1, created_at INTEGER, last_login INTEGER, failed_logins INTEGER DEFAULT 0, locked_until INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS admin_otps (user_id INTEGER PRIMARY KEY, code_hash TEXT, expires_at INTEGER, attempts INTEGER DEFAULT 0, last_sent INTEGER, hour_start INTEGER, sends INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS admin_sessions (token_hash TEXT PRIMARY KEY, user_id INTEGER, created_at INTEGER, expires_at INTEGER);
CREATE TABLE IF NOT EXISTS audit_log (id INTEGER PRIMARY KEY, ts INTEGER, user_id INTEGER, user_email TEXT, action TEXT, target TEXT, detail TEXT);

-- Consent: append-only evidence log + latest state
CREATE TABLE IF NOT EXISTS consent_log (
  id INTEGER PRIMARY KEY, ts INTEGER, consent_id TEXT, visitor_id TEXT, customer_id INTEGER, policy_version TEXT,
  analytics INTEGER, recording INTEGER, marketing INTEGER, personalisation INTEGER, gpc INTEGER, source TEXT);
CREATE INDEX IF NOT EXISTS ix_consent_visitor ON consent_log(visitor_id);

CREATE TABLE IF NOT EXISTS visitors (
  id TEXT PRIMARY KEY, first_seen INTEGER, last_seen INTEGER, visit_count INTEGER DEFAULT 0, total_active_ms INTEGER DEFAULT 0, pageviews INTEGER DEFAULT 0,
  first_referrer TEXT, first_landing TEXT, first_source TEXT, first_medium TEXT, first_campaign TEXT, first_channel TEXT,
  country TEXT, region TEXT, city TEXT, device_type TEXT, browser TEXT, os TEXT, language TEXT, timezone TEXT,
  consent_analytics INTEGER DEFAULT 0, consent_recording INTEGER DEFAULT 0, consent_marketing INTEGER DEFAULT 0, consent_personalisation INTEGER DEFAULT 0,
  customer_id INTEGER, linked_at INTEGER, fbp TEXT, fbc TEXT, ga_cid TEXT, ttp TEXT);
CREATE INDEX IF NOT EXISTS ix_visitors_customer ON visitors(customer_id);
CREATE INDEX IF NOT EXISTS ix_visitors_first ON visitors(first_seen);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY, visitor_id TEXT, started_at INTEGER, last_activity INTEGER, active_ms INTEGER DEFAULT 0,
  pageviews INTEGER DEFAULT 0, clicks INTEGER DEFAULT 0, events INTEGER DEFAULT 0, entry_path TEXT, exit_path TEXT,
  referrer TEXT, referrer_host TEXT, source TEXT, medium TEXT, campaign TEXT, term TEXT, content TEXT, channel TEXT,
  gclid TEXT, fbclid TEXT, ttclid TEXT, msclkid TEXT, landing_url TEXT, is_new_visitor INTEGER DEFAULT 0,
  device_type TEXT, browser TEXT, os TEXT, country TEXT, region TEXT, city TEXT, engaged INTEGER DEFAULT 0, converted INTEGER DEFAULT 0, customer_id INTEGER);
CREATE INDEX IF NOT EXISTS ix_sessions_started ON sessions(started_at);
CREATE INDEX IF NOT EXISTS ix_sessions_visitor ON sessions(visitor_id);
CREATE INDEX IF NOT EXISTS ix_sessions_last ON sessions(last_activity);
CREATE INDEX IF NOT EXISTS ix_sessions_customer ON sessions(customer_id);

CREATE TABLE IF NOT EXISTS pageviews (
  id TEXT PRIMARY KEY, session_id TEXT, visitor_id TEXT, path TEXT, title TEXT, ts INTEGER, last_ts INTEGER,
  active_ms INTEGER DEFAULT 0, max_scroll INTEGER DEFAULT 0, clicks INTEGER DEFAULT 0, product_id TEXT, vp TEXT, doc_h INTEGER);
CREATE INDEX IF NOT EXISTS ix_pv_ts ON pageviews(ts);
CREATE INDEX IF NOT EXISTS ix_pv_session ON pageviews(session_id);
CREATE INDEX IF NOT EXISTS ix_pv_path ON pageviews(path, ts);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY, event_id TEXT UNIQUE, ts INTEGER, visitor_id TEXT, session_id TEXT, customer_id INTEGER,
  name TEXT, path TEXT, product_id TEXT, props TEXT, origin TEXT);
CREATE INDEX IF NOT EXISTS ix_ev_ts ON events(ts);
CREATE INDEX IF NOT EXISTS ix_ev_name ON events(name, ts);
CREATE INDEX IF NOT EXISTS ix_ev_visitor ON events(visitor_id, ts);
CREATE INDEX IF NOT EXISTS ix_ev_session ON events(session_id);
CREATE INDEX IF NOT EXISTS ix_ev_customer ON events(customer_id, ts);
CREATE INDEX IF NOT EXISTS ix_ev_product ON events(product_id, name);

CREATE TABLE IF NOT EXISTS clicks (
  id INTEGER PRIMARY KEY, ts INTEGER, session_id TEXT, pageview_id TEXT, path TEXT, vp TEXT, x_pct REAL, y_px INTEGER, doc_h INTEGER,
  selector TEXT, label TEXT, rage INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS ix_clicks_path ON clicks(path, vp, ts);

CREATE TABLE IF NOT EXISTS attention (day TEXT, path TEXT, vp TEXT, band INTEGER, ms INTEGER DEFAULT 0, PRIMARY KEY(day, path, vp, band));

CREATE TABLE IF NOT EXISTS search_queries (
  id INTEGER PRIMARY KEY, ts INTEGER, visitor_id TEXT, session_id TEXT, customer_id INTEGER, query TEXT, results INTEGER);
CREATE INDEX IF NOT EXISTS ix_search_ts ON search_queries(ts);

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY, sku TEXT, name TEXT, brand TEXT, category TEXT, gender TEXT, family TEXT,
  top_notes TEXT, heart_notes TEXT, base_notes TEXT, price REAL, currency TEXT DEFAULT 'LKR', size_ml INTEGER,
  stock INTEGER DEFAULT 0, hue INTEGER DEFAULT 30, description TEXT, active INTEGER DEFAULT 1, created_at INTEGER);

CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY, name_enc TEXT, email_enc TEXT, email_hash TEXT UNIQUE, phone_enc TEXT, phone_hash TEXT,
  password_hash TEXT, prefs TEXT, created_at INTEGER, registered_via TEXT,
  acq_source TEXT, acq_medium TEXT, acq_campaign TEXT, acq_channel TEXT, acq_landing TEXT, acq_first_seen INTEGER,
  consent_email INTEGER DEFAULT 0, consent_sms INTEGER DEFAULT 0, consent_whatsapp INTEGER DEFAULT 0, consent_ads INTEGER DEFAULT 0, consent_profiling INTEGER DEFAULT 0,
  consent_updated_at INTEGER, unsub_token TEXT, status TEXT DEFAULT 'active', deleted_at INTEGER);
CREATE INDEX IF NOT EXISTS ix_cust_phone ON customers(phone_hash);
CREATE TABLE IF NOT EXISTS customer_sessions (token_hash TEXT PRIMARY KEY, customer_id INTEGER, created_at INTEGER, expires_at INTEGER);
CREATE TABLE IF NOT EXISTS identity_links (id INTEGER PRIMARY KEY, visitor_id TEXT, customer_id INTEGER, method TEXT, ts INTEGER, events_merged INTEGER);

CREATE TABLE IF NOT EXISTS carts (
  id TEXT PRIMARY KEY, visitor_id TEXT, customer_id INTEGER, status TEXT DEFAULT 'open', created_at INTEGER, updated_at INTEGER,
  abandoned_at INTEGER, recovery_token TEXT, reminders_sent INTEGER DEFAULT 0, last_reminder_at INTEGER, recovered_after_reminder INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS ix_carts_status ON carts(status, updated_at);
CREATE TABLE IF NOT EXISTS cart_items (cart_id TEXT, product_id TEXT, qty INTEGER, price REAL, added_at INTEGER, PRIMARY KEY(cart_id, product_id));
CREATE TABLE IF NOT EXISTS checkouts (
  id TEXT PRIMARY KEY, cart_id TEXT, visitor_id TEXT, session_id TEXT, customer_id INTEGER, started_at INTEGER, updated_at INTEGER,
  step TEXT, status TEXT DEFAULT 'started', value REAL, abandoned_at INTEGER);
CREATE INDEX IF NOT EXISTS ix_checkouts_status ON checkouts(status, updated_at);

CREATE TABLE IF NOT EXISTS wishlist (holder TEXT, customer_id INTEGER, product_id TEXT, added_at INTEGER, PRIMARY KEY(holder, product_id));

CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY, public_id TEXT UNIQUE, customer_id INTEGER, visitor_id TEXT, session_id TEXT, cart_id TEXT,
  created_at INTEGER, status TEXT DEFAULT 'paid', subtotal REAL, discount REAL DEFAULT 0, shipping REAL DEFAULT 0, total REAL, currency TEXT,
  payment_method TEXT, ship_name_enc TEXT, ship_addr_enc TEXT, ship_phone_enc TEXT, event_id TEXT, pixel_fired_at INTEGER,
  ft_source TEXT, ft_medium TEXT, ft_campaign TEXT, ft_channel TEXT,
  lt_source TEXT, lt_medium TEXT, lt_campaign TEXT, lt_channel TEXT,
  lnd_source TEXT, lnd_medium TEXT, lnd_campaign TEXT, lnd_channel TEXT, device_type TEXT, via_reminder INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS ix_orders_created ON orders(created_at);
CREATE INDEX IF NOT EXISTS ix_orders_customer ON orders(customer_id);
CREATE TABLE IF NOT EXISTS order_items (order_id INTEGER, product_id TEXT, name TEXT, qty INTEGER, price REAL);
CREATE TABLE IF NOT EXISTS enquiries (id INTEGER PRIMARY KEY, ts INTEGER, customer_id INTEGER, visitor_id TEXT, name_enc TEXT, email_enc TEXT, phone_enc TEXT, message_enc TEXT, product_id TEXT);

CREATE TABLE IF NOT EXISTS affinities (owner_type TEXT, owner_id TEXT, dim TEXT, key TEXT, score REAL, updated_at INTEGER, PRIMARY KEY(owner_type, owner_id, dim, key));
CREATE TABLE IF NOT EXISTS interest (owner_type TEXT, owner_id TEXT, score REAL, updated_at INTEGER, PRIMARY KEY(owner_type, owner_id));
CREATE TABLE IF NOT EXISTS segment_members (person_type TEXT, person_id TEXT, segment TEXT, since INTEGER, PRIMARY KEY(person_type, person_id, segment));
CREATE INDEX IF NOT EXISTS ix_seg ON segment_members(segment);

CREATE TABLE IF NOT EXISTS back_in_stock (id INTEGER PRIMARY KEY, product_id TEXT, customer_id INTEGER, email_enc TEXT, email_hash TEXT, channel TEXT DEFAULT 'email', created_at INTEGER, notified_at INTEGER);
CREATE TABLE IF NOT EXISTS message_templates (key TEXT PRIMARY KEY, channel TEXT, subject TEXT, body TEXT, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS campaigns (id INTEGER PRIMARY KEY, name TEXT, channel TEXT, segment TEXT, subject TEXT, body TEXT, status TEXT DEFAULT 'draft', created_by TEXT, created_at INTEGER, sent_at INTEGER, recipients INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS outbox (
  id INTEGER PRIMARY KEY, ts INTEGER, customer_id INTEGER, channel TEXT, kind TEXT, campaign_id INTEGER, ref TEXT, subject TEXT, body TEXT,
  status TEXT, dedupe_key TEXT UNIQUE, scheduled_at INTEGER, sent_at INTEGER, provider_ref TEXT, error TEXT);
CREATE INDEX IF NOT EXISTS ix_outbox_status ON outbox(status, scheduled_at);
CREATE TABLE IF NOT EXISTS suppressions (channel TEXT, address_hash TEXT, ts INTEGER, reason TEXT, PRIMARY KEY(channel, address_hash));
CREATE TABLE IF NOT EXISTS reviews (id INTEGER PRIMARY KEY, order_pid TEXT, customer_id INTEGER, product_id TEXT, name TEXT, rating INTEGER, body TEXT, status TEXT DEFAULT 'pending', created_at INTEGER, decided_at INTEGER, decided_by TEXT, UNIQUE(order_pid, product_id));
CREATE INDEX IF NOT EXISTS ix_reviews_product ON reviews(product_id, status);
CREATE TABLE IF NOT EXISTS review_photos (name TEXT PRIMARY KEY, order_pid TEXT, product_id TEXT, review_id INTEGER, created_at INTEGER);
CREATE INDEX IF NOT EXISTS ix_rphotos ON review_photos(review_id);
CREATE TABLE IF NOT EXISTS posts (id INTEGER PRIMARY KEY, slug TEXT UNIQUE, title TEXT, description TEXT, body TEXT, cover TEXT, product_ids TEXT, status TEXT DEFAULT 'draft', publish_at INTEGER, created_at INTEGER, updated_at INTEGER);
CREATE TABLE IF NOT EXISTS posts_seeded (slug TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS campaign_spend (id INTEGER PRIMARY KEY, campaign TEXT, source TEXT, medium TEXT, day TEXT, amount REAL);

CREATE TABLE IF NOT EXISTS integration_queue (
  id INTEGER PRIMARY KEY, platform TEXT, event_id TEXT, event_name TEXT, payload TEXT, status TEXT, attempts INTEGER DEFAULT 0,
  next_attempt INTEGER, last_error TEXT, created_at INTEGER, sent_at INTEGER, response TEXT, UNIQUE(platform, event_id));
CREATE INDEX IF NOT EXISTS ix_iq ON integration_queue(status, next_attempt);

CREATE TABLE IF NOT EXISTS dsr_requests (id INTEGER PRIMARY KEY, ts INTEGER, customer_id INTEGER, email_hash TEXT, type TEXT, status TEXT, completed_at INTEGER, handled_by TEXT, note TEXT);
CREATE TABLE IF NOT EXISTS recordings (id TEXT PRIMARY KEY, session_id TEXT, visitor_id TEXT, started_at INTEGER, last_chunk_at INTEGER, events INTEGER DEFAULT 0, bytes INTEGER DEFAULT 0, first_path TEXT, device_type TEXT);
CREATE TABLE IF NOT EXISTS recording_chunks (recording_id TEXT, seq INTEGER, data BLOB, ts INTEGER, PRIMARY KEY(recording_id, seq));
CREATE TABLE IF NOT EXISTS job_runs (name TEXT PRIMARY KEY, last_run INTEGER, last_status TEXT);
`);
try { db.exec('ALTER TABLE admin_users ADD COLUMN phone_enc TEXT'); } catch (e) { /* already there */ }
for (const c of ['payment_status TEXT', 'payment_ref TEXT', 'paid_at INTEGER']) try { raw.exec('ALTER TABLE orders ADD COLUMN ' + c); } catch { /* column already exists */ }
try { raw.exec('ALTER TABLE products ADD COLUMN low_alerted INTEGER DEFAULT 0'); } catch { /* column already exists */ }
try { raw.exec('ALTER TABLE orders ADD COLUMN final_at INTEGER'); } catch { /* column already exists */ }
raw.exec('CREATE TABLE IF NOT EXISTS order_alerts (id INTEGER PRIMARY KEY, ts INTEGER, order_id INTEGER, email TEXT, status TEXT, tries INTEGER DEFAULT 0, error TEXT, UNIQUE(order_id, email))');
raw.exec('CREATE TABLE IF NOT EXISTS stock_mails (id INTEGER PRIMARY KEY, ts INTEGER, product_id TEXT, stock INTEGER, email TEXT, status TEXT, tries INTEGER DEFAULT 0, error TEXT)');
for (const t of ['products', 'orders', 'order_items']) try { raw.exec(`ALTER TABLE ${t} ADD COLUMN preorder INTEGER DEFAULT 0`); } catch { /* column already exists */ }
try { raw.exec('ALTER TABLE products ADD COLUMN image_url TEXT'); } catch { /* column already exists */ }
try { raw.exec('ALTER TABLE products ADD COLUMN images TEXT'); } catch { /* column already exists */ }

module.exports = db;
