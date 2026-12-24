'use strict';
// Marketing automation. Every marketing message is gated by (1) the customer's per-channel opt-in, re-checked at SEND time,
// (2) the suppression list, (3) a frequency cap and (4) a quiet-hours send window. Anonymous visitors are never contacted.
const db = require('../db');
const C = require('../crypto');
const cfg = require('../config');
const S = require('./settings');
const crm = require('./crm');
const commerce = require('./commerce');

// STORE_ORIGIN once the own domain is live; until then Render tells us the public address itself
const origin = () => (cfg.STORE_ORIGIN || process.env.RENDER_EXTERNAL_URL || `http://localhost:${cfg.PORT}`).replace(/\/$/, '');
const DEFAULT_TEMPLATES = {
  'abandoned_cart.email': ['Still thinking it over, {{first_name}}?', 'Hi {{first_name}},\n\nYou left these in your bag at {{shop_name}}:\n\n{{items}}\n\nPick up where you left off: {{recover_url}}\n\nYou might also like:\n{{recommendations}}\n'],
  'abandoned_cart.sms': ['', '{{shop_name}}: your bag is waiting ({{items_short}}). Complete your order: {{recover_url}}'],
  'abandoned_cart.whatsapp': ['', 'Hi {{first_name}}, you left {{items_short}} in your bag at {{shop_name}}. Complete your order here: {{recover_url}}'],
  'order_confirmation.email': ['Your {{shop_name}} order {{order_id}} is confirmed', 'Hi {{first_name}},\n\nThank you for your order. We have received it and will prepare it for delivery.\n\nOrder number: {{order_id}}\nDate: {{order_date}}\nPayment: {{payment_method}}\n\nYOUR ITEMS\n{{items}}\n\nSubtotal: {{subtotal}}\nDelivery: {{delivery}}\nTOTAL: {{total}}\n\nDELIVERING TO\n{{ship_to}}\n\nQuestions about your order? Reply to this email and quote {{order_id}}.\n\nWith thanks,\n{{shop_name}}\n{{shop_url_plain}}'],
  'order_confirmation.sms': ['', '{{shop_name}}: Thank you! Your order {{order_id}} is confirmed. Total {{total}}, {{payment_short}}. {{shop_url_plain}}'],
  'order_packed.sms': ['', '{{shop_name}}: Your order {{order_id}} is packed and will be shipped soon. {{shop_url_plain}}'],
  'order_shipped.sms': ['', '{{shop_name}}: Your order {{order_id}} is on its way.{{cod_note}} {{shop_url_plain}}'],
  'order_out_for_delivery.sms': ['', '{{shop_name}}: Order {{order_id}} is out for delivery.{{cod_note}} {{shop_url_plain}}'],
  'order_delivered.sms': ['', '{{shop_name}}: Your order {{order_id}} has been delivered. Thank you! Shop again: {{shop_url_plain}}'],
  'order_cancelled.sms': ['', '{{shop_name}}: Your order {{order_id}} has been cancelled. Not expected? Contact us: {{shop_url_plain}}'],
  'order_packed.email': ['Your order {{order_id}} is packed', 'Hi {{first_name}},\n\nYour order {{order_id}} is packed and will leave our shop soon. We will tell you when it is on its way.\n\n{{items}}\n\nTOTAL: {{total}}\n\n{{shop_name}}\n{{shop_url_plain}}'],
  'order_shipped.email': ['Your order {{order_id}} is on its way', 'Hi {{first_name}},\n\nYour order {{order_id}} has been shipped and is on its way to you.{{cod_note}}\n\n{{items}}\n\nTOTAL: {{total}}\n\n{{shop_name}}\n{{shop_url_plain}}'],
  'order_out_for_delivery.email': ['Your order {{order_id}} is out for delivery', 'Hi {{first_name}},\n\nYour order {{order_id}} is out for delivery. Please keep your phone near you, the courier may call.{{cod_note}}\n\n{{items}}\n\nTOTAL: {{total}}\n\n{{shop_name}}\n{{shop_url_plain}}'],
  'order_delivered.email': ['Your order has arrived. How was it?', 'Hi {{first_name}},\n\nYour order {{order_id}} has been delivered. Thank you for shopping with us.\n\nWe would like to hear what you think, good or bad. It takes one minute:\n{{feedback_url}}\n\n{{items}}\n\n{{shop_name}}\n{{shop_url_plain}}'],
  'order_cancelled.email': ['Your order {{order_id}} has been cancelled', 'Hi {{first_name}},\n\nYour order {{order_id}} has been cancelled. If you did not expect this, or if you already paid by card, reply to this email and we will help you.\n\n{{items}}\n\n{{shop_name}}\n{{shop_url_plain}}'],
  'welcome.email': ['Welcome to {{shop_name}}, {{first_name}}', 'Hi {{first_name}},\n\nThanks for joining {{shop_name}}. Based on what you have explored, we think you will like:\n{{recommendations}}\n\nHappy discovering.'],
  'back_in_stock.email': ['{{product_name}} is back in stock', 'Good news: {{product_name}} is available again.\n\nShop it now: {{product_url}}'],
  'stock_low.email': ['Boss, {{product_name}}: {{stock_line}}. Please restock', 'Hi Boss,\n\n{{product_name}} {{size}}: {{stock_line}}. Please restock it soon, Boss, so we do not lose any sales.\n\nWhen the new stock arrives, please update the number in the admin, on the Products & Stock page.\n\n{{product_url}}\n\nThank you, Boss.\n{{shop_name}}'],
  'back_in_stock.sms': ['', '{{shop_name}}: {{product_name}} is back in stock: {{product_url}}'],
  'back_in_stock.whatsapp': ['', '{{shop_name}}: {{product_name}} is back in stock: {{product_url}}'],
  'retention.email': ['We miss you, {{first_name}}', 'Hi {{first_name}},\n\nIt has been a while. Here are some fragrances picked for you:\n{{recommendations}}\n\nVisit us: {{shop_url}}'],
  'retention.sms': ['', '{{shop_name}}: we picked a few fragrances for you: {{shop_url}}'],
  'retention.whatsapp': ['', 'Hi {{first_name}}, we picked a few fragrances for you: {{shop_url}}'],
};
// earlier default texts: replaced on start only if the owner never edited them
const OLD_DEFAULTS = {
  'stock_low.email': 'Vanakkam,\n\n{{product_name}} {{size}}: {{stock_line}}. Seekiram restock pannunga.\n\nPuthu stock vanthathum admin-la Products & Stock page-la number-a maathunga.\n\n{{product_url}}\n\n{{shop_name}}',
  'order_confirmation.sms': '{{shop_name}}: Thank you! Your order {{order_id}} is confirmed. Total {{total}}, {{payment_short}}. Quote the order number if you contact us.',
  'order_packed.sms': '{{shop_name}}: Your order {{order_id}} is packed and will be shipped soon.',
  'order_shipped.sms': '{{shop_name}}: Your order {{order_id}} has been shipped and is on its way.{{cod_note}}',
  'order_delivered.sms': '{{shop_name}}: Your order {{order_id}} has been delivered. Thank you for shopping with us!',
  'order_cancelled.sms': '{{shop_name}}: Your order {{order_id}} has been cancelled. If you did not expect this, please contact us.',
};
function seedTemplates() {
  for (const [k, was] of Object.entries(OLD_DEFAULTS)) db.run('UPDATE message_templates SET subject=?, body=?, updated_at=? WHERE key=? AND body=?', ...DEFAULT_TEMPLATES[k], Date.now(), k, was);
  for (const [k, [subject, body]] of Object.entries(DEFAULT_TEMPLATES)) {
    db.run('INSERT OR IGNORE INTO message_templates(key,channel,subject,body,updated_at) VALUES(?,?,?,?,?)', k, k.split('.')[1], subject, body, Date.now());
  }
}
const render = (t, vars) => String(t || '').replace(/\{\{(\w+)\}\}/g, (_, k) => (vars[k] ?? ''));
const template = (kind, ch) => db.get('SELECT * FROM message_templates WHERE key=?', `${kind}.${ch}`);

function contactOf(c, ch) {
  if (!c || c.status !== 'active') return null;
  if (ch === 'email' && c.consent_email) return C.decrypt(c.email_enc);
  if ((ch === 'sms' && c.consent_sms) || (ch === 'whatsapp' && c.consent_whatsapp)) return c.phone_enc ? C.decrypt(c.phone_enc) : null;
  return null;
}
const suppressed = (ch, addr) => !!db.get('SELECT 1 x FROM suppressions WHERE channel=? AND address_hash=?', ch, C.blind(ch === 'email' ? C.normEmail(addr) : C.normPhone(addr)));
const smsOn = () => !!S.get('customer_sms').enabled;
function bestChannel(c, priority) {
  for (const ch of priority) { if (ch === 'sms' && !smsOn()) continue; const a = contactOf(c, ch); if (a && !suppressed(ch, a)) return ch; }
  return null;
}
function recsText(owners, n, exclude = []) {
  const r = commerce.recommend(owners, n, exclude);
  return r.items.map((p) => `- ${p.name} (${p.family}) ${p.currency} ${p.price}: ${origin()}/product/${p.id}?utm_source=crm&utm_medium=email&utm_campaign=recommendations`).join('\n');
}
function ownersFor(customerId) {
  const o = [['c', customerId]]; for (const v of db.all('SELECT id FROM visitors WHERE customer_id=?', customerId)) o.push(['v', v.id]); return o;
}
function baseVars(c) {
  const first = (C.decrypt(c.name_enc) || '').split(' ')[0] || 'there';
  return { first_name: first, shop_name: 'Ceylon Dusk', shop_url: `${origin()}/?utm_source=crm&utm_medium=email&utm_campaign=retention`, unsubscribe_url: `${origin()}/api/store/unsubscribe?t=${c.unsub_token}` };
}

function enqueue({ customerId = null, channel, kind, subject, body, ref = null, dedupeKey, campaignId = null, scheduledAt = Date.now() }) {
  if (channel === 'sms' && !smsOn()) return false;
  const r = db.run('INSERT OR IGNORE INTO outbox(ts,customer_id,channel,kind,campaign_id,ref,subject,body,status,dedupe_key,scheduled_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
    Date.now(), customerId, channel, kind, campaignId, ref, subject, body, 'queued', dedupeKey, scheduledAt);
  return r.changes > 0;
}
function withFooter(ch, body, vars) {
  if (ch === 'email') return `${body}\n\n--\nYou are receiving this because you opted in to marketing emails from ${vars.shop_name}. Unsubscribe: ${vars.unsubscribe_url}`;
  if (ch === 'sms') return `${body} Reply STOP to opt out.`;
  return `${body} Reply STOP to opt out.`;
}


// ---------- order confirmation (a service message, not marketing: it needs no marketing consent) ----------
const ORDER_KINDS = new Set(['order_confirmation', 'order_packed', 'order_shipped', 'order_out_for_delivery', 'order_delivered', 'order_cancelled']);
const feedbackUrl = (order) => `${origin()}/feedback?t=${require('./reviews').token(order)}`;
const PAY_LABEL = { cod: 'Cash on delivery', card_hosted: 'Paid by card' };
function onOrderPlaced(order, customerId, items, ship) {
  const c = db.get('SELECT * FROM customers WHERE id=?', customerId); if (!c || c.status !== 'active') return false;
  const money = (n) => `${order.currency} ${Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
  const v = {
    ...baseVars(c), order_id: order.public_id,
    order_date: new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeStyle: 'short', timeZone: S.get('timezone') }).format(new Date(order.created_at)),
    payment_method: (PAY_LABEL[order.payment_method] || String(order.payment_method || '')) + (order.preorder ? ` (pre-order, delivery in ${commerce.PREORDER.text})` : ''),
    items: items.map((i) => `- ${i.qty} x ${i.name}: ${money(i.qty * i.price)}`).join('\n'),
    subtotal: money(order.subtotal), delivery: order.shipping ? money(order.shipping) : 'Free', total: money(order.total),
    ship_to: [ship?.name, ship?.line1, [ship?.city, ship?.country].filter(Boolean).join(', ')].filter(Boolean).join('\n'),
    shop_url_plain: origin(), payment_short: (order.payment_method === 'cod' ? 'cash on delivery' : 'paid by card') + (order.preorder ? `. Pre-order: delivery in ${commerce.PREORDER.text}` : ''),
  };
  const ref = 'order:' + order.public_id, key = 'order_confirmation:' + order.public_id; let queued = false;
  const te = template('order_confirmation', 'email'), ts = template('order_confirmation', 'sms');
  if (te && enqueue({ customerId, channel: 'email', kind: 'order_confirmation', subject: render(te.subject, v), body: render(te.body, v), ref, dedupeKey: key })) queued = true;
  if (ts && order.ship_phone_enc && enqueue({ customerId, channel: 'sms', kind: 'order_confirmation', subject: '', body: render(ts.body, v), ref, dedupeKey: key + ':sms' })) queued = true;
  return queued;
}

// Email + SMS to the buyer when staff move the order on. One of each per status per order, so switching back and forth never repeats a message.
function onOrderStatus(order) {
  const kind = 'order_' + order.status; if (!ORDER_KINDS.has(kind) || kind === 'order_confirmation') return false;
  const c = db.get('SELECT * FROM customers WHERE id=?', order.customer_id); if (!c || c.status !== 'active') return false;
  const money = (n) => `${order.currency} ${Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 })}`, total = money(order.total);
  const v = { ...baseVars(c), shop_url_plain: origin(), order_id: order.public_id, total, cod_note: order.payment_method === 'cod' ? ` Please keep ${total} ready.` : '',
    items: db.all('SELECT name, qty, price FROM order_items WHERE order_id=?', order.id).map((i) => `- ${i.qty} x ${i.name}: ${money(i.qty * i.price)}`).join('\n'), feedback_url: order.status === 'delivered' ? feedbackUrl(order) : '' };
  const ref = 'order:' + order.public_id, key = `${kind}:${order.public_id}`; let queued = false;
  const te = template(kind, 'email'), ts = template(kind, 'sms');
  if (te && enqueue({ customerId: c.id, channel: 'email', kind, subject: render(te.subject, v), body: render(te.body, v), ref, dedupeKey: key + ':email' })) queued = true;
  if (ts && order.ship_phone_enc && enqueue({ customerId: c.id, channel: 'sms', kind, subject: '', body: render(ts.body, v), ref, dedupeKey: key + ':sms' })) queued = true;
  return queued;
}

// ---------- triggers ----------
function onRegistered(customerId) {
  if (!S.get('automation').welcome.enabled) return;
  const c = db.get('SELECT * FROM customers WHERE id=?', customerId);
  if (!c || !contactOf(c, 'email')) return;
  const t = template('welcome', 'email'); if (!t) return;
  const v = { ...baseVars(c), recommendations: recsText(ownersFor(customerId), S.get('automation').recommendations_count) };
  enqueue({ customerId, channel: 'email', kind: 'welcome', subject: render(t.subject, v), body: withFooter('email', render(t.body, v), v), dedupeKey: `welcome:${customerId}` });
}
function onRestock(productId) {
  if (!S.get('automation').back_in_stock.enabled) return 0;
  const p = db.get('SELECT * FROM products WHERE id=?', productId); if (!p) return 0;
  let n = 0;
  for (const s of db.all('SELECT * FROM back_in_stock WHERE product_id=? AND notified_at IS NULL', productId)) {
    const ch = s.channel || 'email';
    const c = s.customer_id ? db.get('SELECT * FROM customers WHERE id=?', s.customer_id) : null;
    // A back-in-stock request is something the person asked for (one-off service notice). For SMS/WhatsApp we still need that channel's opt-in.
    if (ch !== 'email' && !(c && contactOf(c, ch))) continue;
    const t = template('back_in_stock', ch); if (!t) continue;
    const v = { first_name: c ? baseVars(c).first_name : 'there', shop_name: 'Ceylon Dusk', product_name: p.name, product_url: `${origin()}/product/${p.id}?utm_source=crm&utm_medium=${ch}&utm_campaign=back_in_stock` };
    if (enqueue({ customerId: s.customer_id, channel: ch, kind: 'back_in_stock', ref: 'bis:' + s.id, subject: render(t.subject, v), body: render(t.body, v) + (ch === 'email' ? '\n\n(You asked us to notify you once. No further emails will be sent from this request.)' : ''), dedupeKey: `bis:${s.id}` })) n++;
    db.run('UPDATE back_in_stock SET notified_at=? WHERE id=?', Date.now(), s.id);
  }
  return n;
}

// ---------- scheduled jobs ----------
function markAbandonments() {
  const seg = S.get('segments'), now = Date.now();
  let carts = 0, checkouts = 0;
  for (const c of db.all(`SELECT c.* FROM carts c WHERE c.status='open' AND c.updated_at < ? AND EXISTS(SELECT 1 FROM cart_items i WHERE i.cart_id=c.id)`, now - seg.cart_abandon_minutes * 60000)) {
    db.run("UPDATE carts SET status='abandoned', abandoned_at=? WHERE id=?", now, c.id);
    emitSystemEvent(c.visitor_id, c.customer_id, 'cart_abandoned', `cabn_${c.id}_${c.updated_at}`, { cart_id: c.id, value: db.get('SELECT SUM(qty*price) v FROM cart_items WHERE cart_id=?', c.id).v });
    carts++;
  }
  for (const k of db.all(`SELECT * FROM checkouts WHERE status='started' AND updated_at < ?`, now - seg.checkout_abandon_minutes * 60000)) {
    const cart = db.get('SELECT status FROM carts WHERE id=?', k.cart_id);
    if (cart && cart.status === 'converted') { db.run("UPDATE checkouts SET status='completed' WHERE id=?", k.id); continue; }
    db.run("UPDATE checkouts SET status='abandoned', abandoned_at=? WHERE id=?", now, k.id);
    emitSystemEvent(k.visitor_id, k.customer_id, 'checkout_abandoned', `kabn_${k.id}`, { checkout_id: k.id, value: k.value, step: k.step }, k.session_id);
    checkouts++;
  }
  return { carts, checkouts };
}
// system events are recorded only for visitors who currently consent to analytics
function emitSystemEvent(visitorId, customerId, name, eventId, props, sessionId = null) {
  if (!visitorId) return;
  const v = db.get('SELECT consent_analytics, customer_id FROM visitors WHERE id=?', visitorId);
  if (!v?.consent_analytics) return;
  const sid = sessionId || db.get('SELECT id FROM sessions WHERE visitor_id=? ORDER BY last_activity DESC LIMIT 1', visitorId)?.id || null;
  db.run('INSERT OR IGNORE INTO events(event_id,ts,visitor_id,session_id,customer_id,name,props,origin) VALUES(?,?,?,?,?,?,?,?)', eventId, Date.now(), visitorId, sid, v.customer_id || null, name, JSON.stringify(props), 'system');
}

function queueCartReminders({ onlyCart = null, force = false } = {}) {
  const a = S.get('automation');
  if (!a.abandoned_cart.enabled) return 0;
  let n = 0;
  for (const cart of db.all("SELECT * FROM carts WHERE status='abandoned' AND customer_id IS NOT NULL AND reminders_sent < ? AND (? IS NULL OR id=?)", a.abandoned_cart.delays_hours.length + (force ? 5 : 0), onlyCart, onlyCart)) {
    const delay = (a.abandoned_cart.delays_hours[cart.reminders_sent] ?? 0) * 3600000;
    if (!force && Date.now() < cart.updated_at + delay) continue;
    const c = db.get('SELECT * FROM customers WHERE id=?', cart.customer_id);
    const ch = bestChannel(c, a.abandoned_cart.channel_priority);
    if (!ch) continue;
    const items = db.all('SELECT i.qty, i.price, p.name, i.product_id FROM cart_items i JOIN products p ON p.id=i.product_id WHERE i.cart_id=?', cart.id);
    if (!items.length) continue;
    const t = template('abandoned_cart', ch); if (!t) continue;
    const v = { ...baseVars(c),
      items: items.map((i) => `- ${i.qty} x ${i.name} (${S.get('currency')} ${i.price})`).join('\n'), items_short: items.map((i) => i.name).slice(0, 2).join(', ') + (items.length > 2 ? '…' : ''),
      recover_url: `${origin()}/api/store/cart/recover?token=${cart.recovery_token}&utm_source=crm&utm_medium=${ch}&utm_campaign=abandoned_cart`,
      recommendations: recsText(ownersFor(c.id), S.get('automation').recommendations_count, items.map((i) => i.product_id)) };
    if (enqueue({ customerId: c.id, channel: ch, kind: 'abandoned_cart', ref: 'cart:' + cart.id, subject: render(t.subject, v), body: withFooter(ch, render(t.body, v), v), dedupeKey: `cart:${cart.id}:${cart.reminders_sent}` })) {
      db.run('UPDATE carts SET reminders_sent=reminders_sent+1, last_reminder_at=? WHERE id=?', Date.now(), cart.id); n++;
    }
  }
  return n;
}
function queueRetention() {
  const a = S.get('automation').retention;
  if (!a.enabled) return 0;
  let n = 0; const now = Date.now();
  for (const c of db.all(`SELECT c.*, (SELECT MAX(created_at) FROM orders o WHERE o.customer_id=c.id AND o.status NOT IN ('cancelled','awaiting_payment')) last_order FROM customers c WHERE c.status='active' AND (c.consent_email OR c.consent_sms OR c.consent_whatsapp)`)) {
    if (!c.last_order || now - c.last_order < a.after_days * 86400000) continue;
    if (db.get("SELECT 1 x FROM outbox WHERE customer_id=? AND kind='retention' AND ts>? AND status IN ('queued','sent','dry_run')", c.id, now - a.cooldown_days * 86400000)) continue;
    const open = db.get("SELECT 1 x FROM carts WHERE customer_id=? AND status IN ('open','abandoned') AND updated_at>?", c.id, now - 7 * 86400000);
    if (open) continue;
    const ch = bestChannel(c, S.get('automation').abandoned_cart.channel_priority.slice().sort((x, y) => (x === 'email' ? -1 : y === 'email' ? 1 : 0)));
    if (!ch) continue;
    const t = template('retention', ch); if (!t) continue;
    const v = { ...baseVars(c), recommendations: recsText(ownersFor(c.id), S.get('automation').recommendations_count) };
    if (enqueue({ customerId: c.id, channel: ch, kind: 'retention', subject: render(t.subject, v), body: withFooter(ch, render(t.body, v), v), dedupeKey: `ret:${c.id}:${Math.floor(c.last_order / 86400000)}` })) n++;
  }
  return n;
}
function sendCampaign(campaignId, by) {
  const camp = db.get('SELECT * FROM campaigns WHERE id=?', campaignId);
  if (!camp || camp.status === 'sent') throw crm.httpErr(400, 'Campaign not found or already sent');
  const members = db.all("SELECT person_id FROM segment_members WHERE person_type='c' AND segment=?", camp.segment);
  let queued = 0, skipped = 0;
  for (const m of members) {
    const c = db.get('SELECT * FROM customers WHERE id=?', +m.person_id);
    const addr = contactOf(c, camp.channel);
    if (!addr || suppressed(camp.channel, addr)) { skipped++; continue; }
    const v = { ...baseVars(c), recommendations: recsText(ownersFor(c.id), S.get('automation').recommendations_count) };
    if (enqueue({ customerId: c.id, channel: camp.channel, kind: 'campaign', campaignId, subject: render(camp.subject, v), body: withFooter(camp.channel, render(camp.body, v), v), dedupeKey: `camp:${campaignId}:${c.id}` })) queued++;
  }
  db.run("UPDATE campaigns SET status='sent', sent_at=?, recipients=? WHERE id=?", Date.now(), queued, campaignId);
  return { queued, skipped_no_consent_or_suppressed: skipped, anonymous_visitors_excluded: db.get("SELECT COUNT(*) n FROM segment_members WHERE person_type='v' AND segment=?", camp.segment).n };
}

// ---------- delivery ----------
const hourIn = (tz) => +new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hour12: false, timeZone: tz }).format(new Date()) % 24;
const MARKETING = new Set(['abandoned_cart', 'welcome', 'retention', 'campaign']);

// Keep the gateway's own reason (it may be in message, errors[] or data) so a failed SMS can be fixed; never log the key.
function gatewayError(j, r, secret) {
  const parts = [j.message, j.errors, j.error, j.data].filter((x) => x && (typeof x !== 'object' || Object.keys(x).length)).map((x) => (typeof x === 'string' ? x : JSON.stringify(x)));
  let t = `${parts.join(' ') || j.status || 'no reason given'} (HTTP ${r.status ?? '?'})`;
  if (secret) t = t.split(secret).join('***');
  return t.slice(0, 220);
}
// Account health from Notify.lk: { active, balance }. Null when Notify.lk is not configured.
async function smsAccount() {
  if (!cfg.NOTIFYLK_USER_ID || !cfg.NOTIFYLK_API_KEY) return null;
  const r = await fetch('https://app.notify.lk/api/v1/status?' + new URLSearchParams({ user_id: cfg.NOTIFYLK_USER_ID, api_key: cfg.NOTIFYLK_API_KEY }));
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.status !== 'success') return { error: gatewayError(j, r, cfg.NOTIFYLK_API_KEY), sender_id: cfg.NOTIFYLK_SENDER_ID };
  return { active: j.data?.active, balance: j.data?.acc_balance, sender_id: cfg.NOTIFYLK_SENDER_ID };
}

const mailReady = () => !!(cfg.SMTP_URL || (cfg.SMTP_HOST && cfg.SMTP_USER && cfg.SMTP_PASS));
const mailer = () => require('nodemailer').createTransport(cfg.SMTP_URL || { host: cfg.SMTP_HOST, port: cfg.SMTP_PORT, secure: cfg.SMTP_PORT === 465, requireTLS: cfg.SMTP_PORT !== 465, auth: { user: cfg.SMTP_USER, pass: cfg.SMTP_PASS }, connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 30000 });
// Logs in to the mailbox once at start and says in the log whether it worked. Sends nothing.
async function checkMailbox() {
  if (!mailReady()) return console.log('[mail] not connected');
  try { await mailer().verify(); console.log('[mail] mailbox login works'); } catch (e) { console.error('[mail] mailbox login FAILED:', e.code || '', String(e.response || e.message).slice(0, 200), `(user ${cfg.SMTP_USER}, extra spaces in password: ${/^\s|\s$/.test(process.env.SMTP_PASS || '') ? 'yes, removed' : 'no'})`); }
}
async function deliver(ch, to, subject, body, html) {
  if (ch === 'email') {
    if (!mailReady()) return { status: 'dry_run' };
    const r = await mailer().sendMail({ from: cfg.MAIL_FROM, to, subject, text: body, html });
    return { status: 'sent', ref: r.messageId };
  }
  if (ch === 'sms') {
    const num = String(to).replace(/[^\d]/g, ''); // gateways want 94771234567 (no plus)
    if (cfg.NOTIFYLK_USER_ID && cfg.NOTIFYLK_API_KEY && cfg.NOTIFYLK_SENDER_ID) {
      const r = await fetch('https://app.notify.lk/api/v1/send', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ user_id: cfg.NOTIFYLK_USER_ID, api_key: cfg.NOTIFYLK_API_KEY, sender_id: cfg.NOTIFYLK_SENDER_ID, to: num, message: body }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || j.status !== 'success') throw new Error('Notify.lk: ' + gatewayError(j, r, cfg.NOTIFYLK_API_KEY));
      return { status: 'sent', ref: 'notifylk' };
    }
    if (cfg.TEXTLK_API_TOKEN && cfg.TEXTLK_SENDER_ID) {
      const r = await fetch('https://app.text.lk/api/v3/sms/send', { method: 'POST', headers: { Authorization: 'Bearer ' + cfg.TEXTLK_API_TOKEN, 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ recipient: num, sender_id: cfg.TEXTLK_SENDER_ID, type: 'plain', message: body }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || String(j.status).toLowerCase() === 'error') throw new Error('Text.lk: ' + gatewayError(j, r, cfg.TEXTLK_API_TOKEN));
      return { status: 'sent', ref: 'textlk' };
    }
    if (!cfg.TWILIO_SID || !cfg.TWILIO_TOKEN || !cfg.TWILIO_FROM) return { status: 'dry_run' };
    const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${cfg.TWILIO_SID}/Messages.json`, { method: 'POST', headers: { Authorization: 'Basic ' + Buffer.from(`${cfg.TWILIO_SID}:${cfg.TWILIO_TOKEN}`).toString('base64'), 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ To: to, From: cfg.TWILIO_FROM, Body: body }) });
    const j = await r.json(); if (!r.ok) throw new Error(j.message || 'Twilio error');
    return { status: 'sent', ref: j.sid };
  }
  if (ch === 'whatsapp') {
    if (!cfg.WHATSAPP_TOKEN || !cfg.WHATSAPP_PHONE_ID) return { status: 'dry_run' };
    const tpl = process.env.WHATSAPP_TEMPLATE;
    const payload = tpl ? { messaging_product: 'whatsapp', to: to.replace('+', ''), type: 'template', template: { name: tpl, language: { code: 'en' }, components: [{ type: 'body', parameters: [{ type: 'text', text: body.slice(0, 900) }] }] } }
      : { messaging_product: 'whatsapp', to: to.replace('+', ''), type: 'text', text: { body } };
    const r = await fetch(`https://graph.facebook.com/v21.0/${cfg.WHATSAPP_PHONE_ID}/messages`, { method: 'POST', headers: { Authorization: 'Bearer ' + cfg.WHATSAPP_TOKEN, 'content-type': 'application/json' }, body: JSON.stringify(payload) });
    const j = await r.json(); if (!r.ok) throw new Error(j.error?.message || 'WhatsApp error');
    return { status: 'sent', ref: j.messages?.[0]?.id };
  }
  throw new Error('Unknown channel');
}

async function processOutbox(limit = 30) {
  const a = S.get('automation'), tz = S.get('timezone');
  const rows = db.all("SELECT * FROM outbox WHERE status='queued' AND scheduled_at<=? ORDER BY id LIMIT ?", Date.now(), limit);
  let sent = 0;
  for (const m of rows) {
    const marketing = MARKETING.has(m.kind);
    let to = null, c = null;
    if (m.ref?.startsWith('bis:')) {
      const sub = db.get('SELECT * FROM back_in_stock WHERE id=?', +m.ref.slice(4));
      c = m.customer_id ? db.get('SELECT * FROM customers WHERE id=?', m.customer_id) : null;
      to = m.channel === 'email' ? C.decrypt(sub?.email_enc) : (c ? contactOf(c, m.channel) : null);
      if (to && suppressed(m.channel, to) ) to = null;
    } else {
      c = db.get('SELECT * FROM customers WHERE id=?', m.customer_id);
      if (ORDER_KINDS.has(m.kind)) { // service message: no marketing consent needed. SMS goes to the delivery number given for THIS order.
        const enc = !c || c.status !== 'active' ? null : m.channel === 'sms' ? db.get('SELECT ship_phone_enc p FROM orders WHERE public_id=?', String(m.ref || '').slice(6))?.p : c.email_enc;
        to = enc ? C.decrypt(enc) : null;
      }
      else {
        to = contactOf(c, m.channel); // consent re-checked now, not at queue time
        if (to && suppressed(m.channel, to)) to = null;
      }
    }
    if (m.channel === 'sms' && !smsOn()) { db.run("UPDATE outbox SET status='skipped', error='Customer SMS is switched off' WHERE id=?", m.id); continue; }
    if (!to) { db.run("UPDATE outbox SET status='skipped', error='no consent / no address / suppressed at send time' WHERE id=?", m.id); continue; }
    if (marketing && m.channel === 'email' && mailReady() && !cfg.SMTP_URL) { db.run("UPDATE outbox SET status='skipped', error='The order mailbox does not send marketing. Connect a bulk-mail service (SMTP_URL).' WHERE id=?", m.id); continue; }
    if (marketing) {
      const h = hourIn(tz);
      if (h < a.send_window.start || h >= a.send_window.end) { db.run('UPDATE outbox SET scheduled_at=? WHERE id=?', Date.now() + 30 * 60000, m.id); continue; }
      const recent = db.get("SELECT 1 x FROM outbox WHERE customer_id=? AND id<>? AND kind IN ('abandoned_cart','welcome','retention','campaign') AND status IN ('sent','dry_run') AND sent_at>?", m.customer_id, m.id, Date.now() - a.frequency_cap_hours * 3600000);
      if (recent) { db.run('UPDATE outbox SET scheduled_at=? WHERE id=?', Date.now() + 3600000, m.id); continue; }
    }
    // claim the row first: the timer and a live request can run at the same moment, and only one may send it
    if (!db.run("UPDATE outbox SET status='sending' WHERE id=? AND status='queued'", m.id).changes) continue;
    try {
      // the designed version is built from the order at send time, so no address is stored in the outbox twice
      const order = ORDER_KINDS.has(m.kind) && m.channel === 'email' ? db.get('SELECT * FROM orders WHERE public_id=?', String(m.ref || '').slice(6)) : null;
      const r = await deliver(m.channel, to, m.subject, m.body, order ? require('./orderMail').html(order, m.kind) : undefined);
      db.run('UPDATE outbox SET status=?, sent_at=?, provider_ref=? WHERE id=?', r.status, Date.now(), r.ref || null, m.id); sent++;
    } catch (e) { db.run("UPDATE outbox SET status='failed', error=? WHERE id=?", String(e.message).slice(0, 300), m.id); }
  }
  return sent;
}

function unsubscribe(token, channel) {
  const c = db.get('SELECT * FROM customers WHERE unsub_token=?', token);
  if (!c) return false;
  const chs = channel && ['email', 'sms', 'whatsapp'].includes(channel) ? [channel] : ['email', 'sms', 'whatsapp'];
  const consents = {}; for (const ch of chs) consents[ch] = false;
  crm.setConsents(c.id, consents, 'unsubscribe_link');
  if (chs.includes('email')) db.run("INSERT OR REPLACE INTO suppressions(channel,address_hash,ts,reason) VALUES('email',?,?,'unsubscribe')", C.blind(C.normEmail(C.decrypt(c.email_enc))), Date.now());
  return true;
}

// One-off SMS (used for password codes). Returns true only when the provider accepted it; in dry-run nothing is "sent".
async function sendSms(to, text) { const r = await deliver('sms', to, '', text); return r.status === 'sent'; }

module.exports = { deliver, checkMailbox, mailReady, feedbackUrl, PAY_LABEL, origin, onOrderStatus, smsAccount, sendSms, seedTemplates, onOrderPlaced, onRegistered, onRestock, markAbandonments, queueCartReminders, queueRetention, sendCampaign, processOutbox, unsubscribe, template, render, DEFAULT_TEMPLATES, contactOf };
