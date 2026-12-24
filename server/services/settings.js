'use strict';
const db = require('../db');
const { encrypt, decrypt } = require('../crypto');

// Every tunable lives here, editable from the admin dashboard.
const DEFAULTS = {
  currency: 'LKR',
  timezone: 'Asia/Colombo',
  consent: {
    policy_version: '2026-12',
    banner_title: 'Your privacy choices',
    banner_text: 'We use first-party analytics to understand how the shop is used, and, only if you agree, session recordings, marketing pixels and personalisation. Nothing optional is switched on until you choose.',
  },
  tracking: {
    session_timeout_min: 30,
    idle_cutoff_sec: 30,           // no input for this long = not "active"
    engaged_min_sec: 10,           // GA4-style engaged session threshold
    recording_enabled: true,
    recording_sample_rate: 1,      // 0..1, decided client-side
    recording_excluded_paths: ['/checkout', '/account', '/login'],
    live_window_min: 5,
    exclude_paths: ['/admin'],
  },
  scoring: {
    half_life_days: 14,
    weights: { page_view: 0.2, view_item: 2, view_item_list: 0.5, search: 1.5, select_item: 1, add_to_wishlist: 8, add_to_cart: 12, remove_from_cart: -4, begin_checkout: 20, scroll_75: 1, long_view: 3, generate_lead: 15, sign_up: 6, purchase: 0 },
    affinity_multiplier: { category: 1, family: 1.2, note: 0.6, brand: 0.8 },
    interested_threshold: 8,
    high_intent_threshold: 30,
  },
  segments: {
    interested_min_product_views: 3,
    vip_min_spend: 2500,
    vip_min_orders: 5,
    inactive_days: 90,
    cart_abandon_minutes: 60,
    checkout_abandon_minutes: 45,
    new_visitor_days: 30,
  },
  automation: {
    abandoned_cart: { enabled: true, delays_hours: [1, 24], channel_priority: ['whatsapp', 'email', 'sms'] },
    welcome: { enabled: true },
    back_in_stock: { enabled: true },
    retention: { enabled: true, after_days: 60, cooldown_days: 30 },
    frequency_cap_hours: 24,
    send_window: { start: 9, end: 21 },
    recommendations_count: 3,
  },
  customer_sms: { enabled: false }, // paid text messages to customers; the owner switched them off, emails do the job
  order_alert: { emails: [] }, // who gets an email for every new order; typed in the admin
  stock_alert: { alert_at: 1, low_tag_at: 3, emails: [] }, // who is told when a perfume is almost gone; the addresses are typed in the admin
  retention: {
    events_days: 395,
    sessions_days: 395,
    recordings_days: 30,
    outbox_days: 180,
    inactive_customer_months: 36,
    dsr_sla_days: 30,
  },
  integrations: {
    gtm_id: '', ga4_id: '', ga4_load_directly: false, ga4_api_secret: '',
    google_ads_id: '', google_ads_purchase_label: '', google_ads_enhanced: true,
    meta_pixel_id: '', meta_capi_token: '', meta_test_code: '',
    tiktok_pixel_id: '', tiktok_token: '', tiktok_test_code: '',
    clarity_id: '',
    server_events: ['view_item', 'add_to_cart', 'add_to_wishlist', 'begin_checkout', 'purchase', 'sign_up', 'generate_lead', 'search'],
    ga4_server_events: ['purchase'],
    attribution_window_days: 30,
  },
};
const SECRET_KEYS = ['ga4_api_secret', 'meta_capi_token', 'tiktok_token'];

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
function merge(base, over) {
  const out = Array.isArray(base) ? base.slice() : { ...base };
  if (!isObj(over)) return out;
  for (const k of Object.keys(over)) out[k] = isObj(base[k]) && isObj(over[k]) ? merge(base[k], over[k]) : over[k];
  return out;
}

let memo = null;
function all() {
  if (memo) return memo;
  let cfg = JSON.parse(JSON.stringify(DEFAULTS));
  for (const r of db.all('SELECT key, value FROM settings')) {
    try { cfg[r.key] = isObj(cfg[r.key]) ? merge(cfg[r.key], JSON.parse(r.value)) : JSON.parse(r.value); } catch {}
  }
  // decrypt secrets in memory only
  for (const k of SECRET_KEYS) if (cfg.integrations[k]) { try { cfg.integrations[k] = decrypt(cfg.integrations[k]) || ''; } catch { cfg.integrations[k] = ''; } }
  memo = cfg;
  return cfg;
}
function get(section) { return all()[section]; }
function set(section, value) {
  if (!(section in DEFAULTS)) throw new Error('Unknown settings section');
  const cur = JSON.parse(db.get('SELECT value FROM settings WHERE key=?', section)?.value || 'null');
  let next = isObj(DEFAULTS[section]) ? merge(merge(DEFAULTS[section], cur || {}), value) : value;
  if (section === 'integrations') {
    // keep existing secret when the UI sends the masked placeholder / empty; encrypt on write
    const old = all().integrations;
    next = { ...next };
    for (const k of SECRET_KEYS) {
      const v = value[k];
      next[k] = (v === undefined || v === '' || v === '********') ? (old[k] ? encrypt(old[k]) : '') : encrypt(v);
    }
  }
  db.run('INSERT INTO settings(key,value,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at', section, JSON.stringify(next), Date.now());
  memo = null;
  return get(section);
}
// For the admin UI: never expose secrets.
function forAdmin() {
  const cfg = JSON.parse(JSON.stringify(all()));
  for (const k of SECRET_KEYS) cfg.integrations[k] = cfg.integrations[k] ? '********' : '';
  return cfg;
}
// For the browser: only public identifiers.
function publicConfig() {
  const c = all(), i = c.integrations;
  return {
    consent: c.consent,
    tracking: { recording_enabled: c.tracking.recording_enabled, recording_sample_rate: c.tracking.recording_sample_rate, recording_excluded_paths: c.tracking.recording_excluded_paths, idle_cutoff_sec: c.tracking.idle_cutoff_sec, exclude_paths: c.tracking.exclude_paths },
    integrations: { gtm_id: i.gtm_id, ga4_id: i.ga4_id, ga4_load_directly: i.ga4_load_directly, google_ads_id: i.google_ads_id, google_ads_purchase_label: i.google_ads_purchase_label, google_ads_enhanced: i.google_ads_enhanced, meta_pixel_id: i.meta_pixel_id, tiktok_pixel_id: i.tiktok_pixel_id, clarity_id: i.clarity_id },
    currency: c.currency,
  };
}
module.exports = { all, get, set, forAdmin, publicConfig, DEFAULTS };
