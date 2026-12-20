'use strict';
// Server-side event forwarding (Meta Conversions API, TikTok Events API, GA4 Measurement Protocol).
// De-duplication:
//   * every event has ONE event_id, minted by the backend (or the browser for view events);
//   * the browser pixel is told the same id (Meta eventID / TikTok event_id / GA4 + Ads transaction_id), so each platform
//     de-duplicates the browser + server copies;
//   * integration_queue has UNIQUE(platform, event_id), so retries / double posts can never double-send.
// Meta & TikTok are only fed when the visitor gave MARKETING consent. GA4 server events only need ANALYTICS consent.
const db = require('../db');
const S = require('./settings');
const C = require('../crypto');
const cfg = require('../config');

const META_MAP = { page_view: 'PageView', view_item: 'ViewContent', add_to_cart: 'AddToCart', add_to_wishlist: 'AddToWishlist', begin_checkout: 'InitiateCheckout', purchase: 'Purchase', search: 'Search', sign_up: 'CompleteRegistration', generate_lead: 'Lead' };
const TT_MAP = { view_item: 'ViewContent', add_to_cart: 'AddToCart', add_to_wishlist: 'AddToWishlist', begin_checkout: 'InitiateCheckout', purchase: 'CompletePayment', search: 'Search', sign_up: 'CompleteRegistration', generate_lead: 'SubmitForm' };

function configured(platform, i = S.get('integrations')) {
  if (platform === 'meta') return !!(i.meta_pixel_id && i.meta_capi_token);
  if (platform === 'tiktok') return !!(i.tiktok_pixel_id && i.tiktok_token);
  if (platform === 'ga4') return !!(i.ga4_id && i.ga4_api_secret);
  return false;
}

function enqueueFromEvent({ name, eventId, path, props = {}, visitor, session, productId, req }) {
  const i = S.get('integrations');
  const wantsMarketing = ['meta', 'tiktok'].filter((p) => configured(p, i) && visitor.consent_marketing && i.server_events.includes(name));
  const wantsGa4 = configured('ga4', i) && visitor.consent_analytics && i.ga4_server_events.includes(name);
  if (!wantsMarketing.length && !wantsGa4) return;

  const items = props.items || (productId ? [{ product_id: productId, qty: 1, price: props.price }] : []);
  const value = props.value ?? (items.length ? items.reduce((a, x) => a + (x.price || 0) * (x.qty || 1), 0) : undefined);
  const base = (cfg.STORE_ORIGIN || (req?.host ? `https://${req.host}` : ''));
  const payload = {
    name, event_id: eventId, ts: Math.floor(Date.now() / 1000), visitor_id: visitor.id,
    url: base + (path || '/'), xid: require('./tracking').xid(visitor.id),
    fbp: visitor.fbp || null, fbc: visitor.fbc || (session?.fbclid ? `fb.1.${Date.now()}.${session.fbclid}` : null), ttp: visitor.ttp || null,
    ttclid: session?.ttclid || null, gclid: session?.gclid || null, ga_cid: visitor.ga_cid || null, session_id: session?.id || null,
    value, currency: props.currency || S.get('currency'), items, order_id: props.order_id || null, query: props.query || null, user: props.user || null,
    ua: req?.ua || null, ip: req?.ip || null, // transient: scrubbed after dispatch
  };
  const ins = (platform) => db.run('INSERT OR IGNORE INTO integration_queue(platform,event_id,event_name,payload,status,next_attempt,created_at) VALUES(?,?,?,?,?,?,?)',
    platform, eventId, name, JSON.stringify(payload), 'pending', Date.now(), Date.now());
  if (wantsMarketing.includes('meta') && META_MAP[name]) ins('meta');
  if (wantsMarketing.includes('tiktok') && TT_MAP[name]) ins('tiktok');
  if (wantsGa4) ins('ga4');
}

// ---------- request builders ----------
function buildMeta(p, i) {
  const user_data = { client_user_agent: p.ua || undefined, client_ip_address: p.ip || undefined, fbp: p.fbp || undefined, fbc: p.fbc || undefined, external_id: [p.xid] };
  if (p.user?.em) user_data.em = [p.user.em];
  if (p.user?.ph) user_data.ph = [p.user.ph];
  const custom = {};
  if (p.value !== undefined) { custom.value = +(+p.value).toFixed(2); custom.currency = p.currency; }
  if (p.items?.length) { custom.content_type = 'product'; custom.content_ids = p.items.map((x) => x.product_id); custom.contents = p.items.map((x) => ({ id: x.product_id, quantity: x.qty || 1, item_price: x.price })); custom.num_items = p.items.reduce((a, x) => a + (x.qty || 1), 0); }
  if (p.order_id) custom.order_id = p.order_id;
  if (p.query) custom.search_string = p.query;
  const body = { data: [{ event_name: META_MAP[p.name], event_time: p.ts, event_id: p.event_id, event_source_url: p.url, action_source: 'website', user_data, custom_data: custom }] };
  if (i.meta_test_code) body.test_event_code = i.meta_test_code;
  return { url: `https://graph.facebook.com/v21.0/${encodeURIComponent(i.meta_pixel_id)}/events?access_token=${encodeURIComponent(i.meta_capi_token)}`, headers: {}, body };
}
function buildTikTok(p, i) {
  const user = { external_id: p.xid, ttp: p.ttp || undefined, ttclid: p.ttclid || undefined, ip: p.ip || undefined, user_agent: p.ua || undefined };
  if (p.user?.em) user.email = p.user.em;
  if (p.user?.ph) user.phone = p.user.ph;
  const properties = {};
  if (p.value !== undefined) { properties.value = +(+p.value).toFixed(2); properties.currency = p.currency; }
  if (p.items?.length) { properties.content_type = 'product'; properties.contents = p.items.map((x) => ({ content_id: x.product_id, quantity: x.qty || 1, price: x.price })); }
  if (p.query) properties.query = p.query;
  const body = { event_source: 'web', event_source_id: i.tiktok_pixel_id, data: [{ event: TT_MAP[p.name], event_time: p.ts, event_id: p.event_id, user, page: { url: p.url }, properties }] };
  if (i.tiktok_test_code) body.test_event_code = i.tiktok_test_code;
  return { url: 'https://business-api.tiktok.com/open_api/v1.3/event/track/', headers: { 'Access-Token': i.tiktok_token }, body };
}
function buildGa4(p, i) {
  const params = { engagement_time_msec: 100, session_id: undefined };
  if (p.value !== undefined) { params.value = +(+p.value).toFixed(2); params.currency = p.currency; }
  if (p.order_id) params.transaction_id = p.order_id; // GA4 de-duplicates purchases by transaction_id
  if (p.items?.length) params.items = p.items.map((x) => ({ item_id: x.product_id, item_name: x.name, quantity: x.qty || 1, price: x.price }));
  if (p.gclid) params.gclid = p.gclid;
  const cid = p.ga_cid || `${parseInt(p.xid.slice(0, 8), 16)}.${parseInt(p.xid.slice(8, 16), 16)}`;
  return { url: `https://www.google-analytics.com/mp/collect?measurement_id=${encodeURIComponent(i.ga4_id)}&api_secret=${encodeURIComponent(i.ga4_api_secret)}`, headers: {}, body: { client_id: cid, events: [{ name: p.name, params }] } };
}
const BUILD = { meta: buildMeta, tiktok: buildTikTok, ga4: buildGa4 };

async function post(req) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 10000);
  try {
    const r = await fetch(req.url, { method: 'POST', headers: { 'content-type': 'application/json', ...req.headers }, body: JSON.stringify(req.body), signal: ctl.signal });
    const text = await r.text();
    return { ok: r.ok, status: r.status, text: text.slice(0, 500) };
  } finally { clearTimeout(t); }
}

async function flush(limit = 25) {
  const i = S.get('integrations');
  const rows = db.all("SELECT * FROM integration_queue WHERE status='pending' AND next_attempt<=? ORDER BY id LIMIT ?", Date.now(), limit);
  for (const r of rows) {
    if (!configured(r.platform, i)) { db.run("UPDATE integration_queue SET status='skipped', last_error='credentials removed' WHERE id=?", r.id); continue; }
    const p = JSON.parse(r.payload);
    try {
      const res = await post(BUILD[r.platform](p, i));
      if (res.ok) {
        delete p.ip; delete p.ua; delete p.user; // do not keep transient identifiers once delivered
        db.run("UPDATE integration_queue SET status='sent', sent_at=?, attempts=attempts+1, response=?, payload=? WHERE id=?", Date.now(), res.text, JSON.stringify(p), r.id);
      } else throw new Error(`HTTP ${res.status} ${res.text}`);
    } catch (e) {
      const n = r.attempts + 1;
      db.run('UPDATE integration_queue SET status=?, attempts=?, next_attempt=?, last_error=? WHERE id=?', n >= 6 ? 'failed' : 'pending', n, Date.now() + Math.pow(2, n) * 60000, String(e.message).slice(0, 300), r.id);
    }
  }
  return rows.length;
}

// Admin "send test event": uses the platform test codes, returns the platform's raw answer.
async function sendTest(platform) {
  const i = S.get('integrations');
  if (!BUILD[platform]) throw new Error('Unknown platform');
  if (!configured(platform, i)) throw new Error('Platform is not configured (pixel/ID and access token / API secret required)');
  const eid = 'test_' + C.token(8);
  const p = { name: platform === 'ga4' ? 'purchase' : 'purchase', event_id: eid, ts: Math.floor(Date.now() / 1000), visitor_id: 'test', url: (cfg.STORE_ORIGIN || 'https://example.com') + '/', xid: C.sha256('test').slice(0, 32), value: 1, currency: S.get('currency'), items: [{ product_id: 'test', qty: 1, price: 1 }], order_id: eid };
  const res = await post(BUILD[platform](p, i));
  return { event_id: eid, ok: res.ok, status: res.status, response: res.text };
}

function status() {
  const i = S.get('integrations');
  const out = {};
  for (const p of ['meta', 'tiktok', 'ga4']) {
    const c = db.all('SELECT status, COUNT(*) n FROM integration_queue WHERE platform=? GROUP BY status', p);
    out[p] = { configured: configured(p, i), counts: Object.fromEntries(c.map((x) => [x.status, x.n])) };
  }
  out.client = { gtm: !!i.gtm_id, ga4: !!i.ga4_id, google_ads: !!i.google_ads_id, meta_pixel: !!i.meta_pixel_id, tiktok_pixel: !!i.tiktok_pixel_id, clarity: !!i.clarity_id };
  return out;
}

module.exports = { enqueueFromEvent, flush, sendTest, status, configured };
