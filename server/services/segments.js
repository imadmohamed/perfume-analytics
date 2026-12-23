'use strict';
// Rule-based segmentation over REAL collected data. Thresholds come from Settings → Segments / Scoring.
// "Person" = a customer (identified, linked browsing merged in) or an anonymous visitor (analytics-consented cookie id).
const db = require('../db');
const S = require('./settings');
const scoring = require('./scoring');

const SEGMENTS = [
  ['new_visitors', 'New visitors', 'First visit only, no purchase'],
  ['returning_visitors', 'Returning visitors', '2+ visits, no purchase'],
  ['interested', 'Interested visitors', 'Interest score or product views above threshold, not yet high intent, no purchase'],
  ['high_intent', 'High-intent visitors', 'High interest score, or cart / wishlist / checkout activity in the last 7 days, no purchase since'],
  ['abandoned_cart', 'Abandoned cart customers', 'Has a cart with items that went idle'],
  ['first_time_buyers', 'First-time buyers', 'Exactly one order'],
  ['repeat_buyers', 'Repeat buyers', 'Two or more orders'],
  ['vip', 'VIP customers', 'Lifetime spend or order count above VIP thresholds'],
  ['inactive', 'Inactive customers', 'No visit or order for the configured number of days'],
];

function compute() {
  const seg = S.get('segments'), sc = S.get('scoring'), now = Date.now(), DAY = 86400000;
  const people = new Map(); // key -> {type,id,orders,spent,visits,lastActive,views,score,intentTs,cartAb}
  const P = (type, id) => { const k = type + ':' + id; let p = people.get(k); if (!p) { p = { type, id: String(id), orders: 0, spent: 0, visits: 0, lastActive: 0, views: 0, score: 0, intentTs: 0, lastOrder: 0, cartAb: false, firstSeen: now }; people.set(k, p); } return p; };

  for (const c of db.all("SELECT id FROM customers WHERE status='active'")) P('c', c.id);
  for (const v of db.all('SELECT id, customer_id, visit_count, last_seen, first_seen FROM visitors WHERE consent_analytics=1 AND customer_id IS NULL')) { const p = P('v', v.id); p.visits = v.visit_count; p.lastActive = v.last_seen; p.firstSeen = v.first_seen; }
  for (const r of db.all('SELECT customer_id id, SUM(visit_count) visits, MAX(last_seen) last, MIN(first_seen) first FROM visitors WHERE customer_id IS NOT NULL GROUP BY customer_id')) { const p = people.get('c:' + r.id); if (p) { p.visits = r.visits; p.lastActive = r.last; p.firstSeen = r.first; } }
  for (const r of db.all("SELECT customer_id id, COUNT(*) n, SUM(total) s, MAX(created_at) last FROM orders WHERE customer_id IS NOT NULL AND status NOT IN ('cancelled','awaiting_payment') GROUP BY customer_id")) { const p = people.get('c:' + r.id); if (p) { p.orders = r.n; p.spent = r.s; p.lastOrder = r.last; p.lastActive = Math.max(p.lastActive, r.last); } }
  // product views / recent intent
  for (const r of db.all("SELECT customer_id id, COUNT(*) n FROM events WHERE name='view_item' AND customer_id IS NOT NULL GROUP BY customer_id")) { const p = people.get('c:' + r.id); if (p) p.views = r.n; }
  for (const r of db.all("SELECT visitor_id id, COUNT(*) n FROM events WHERE name='view_item' AND customer_id IS NULL GROUP BY visitor_id")) { const p = people.get('v:' + r.id); if (p) p.views = r.n; }
  const intentNames = "('add_to_cart','begin_checkout','add_to_wishlist','generate_lead')";
  for (const r of db.all(`SELECT customer_id id, MAX(ts) t FROM events WHERE name IN ${intentNames} AND customer_id IS NOT NULL AND ts>? GROUP BY customer_id`, now - 7 * DAY)) { const p = people.get('c:' + r.id); if (p) p.intentTs = r.t; }
  for (const r of db.all(`SELECT visitor_id id, MAX(ts) t FROM events WHERE name IN ${intentNames} AND customer_id IS NULL AND ts>? GROUP BY visitor_id`, now - 7 * DAY)) { const p = people.get('v:' + r.id); if (p) p.intentTs = r.t; }
  for (const r of db.all("SELECT customer_id id FROM carts WHERE status='abandoned' AND customer_id IS NOT NULL AND EXISTS(SELECT 1 FROM cart_items i WHERE i.cart_id=carts.id)")) { const p = people.get('c:' + r.id); if (p) p.cartAb = true; }
  for (const r of db.all("SELECT visitor_id id FROM carts WHERE status='abandoned' AND customer_id IS NULL AND visitor_id IS NOT NULL AND EXISTS(SELECT 1 FROM cart_items i WHERE i.cart_id=carts.id)")) { const p = people.get('v:' + r.id); if (p) p.cartAb = true; }

  const out = new Map(); // key -> Set(segment)
  for (const [k, p] of people) {
    if (!p.lastActive && p.type === 'c' && !p.orders) p.lastActive = now; // freshly created profile
    p.score = scoring.score(p.type, p.id);
    const s = new Set();
    const buyer = p.orders > 0;
    if (!buyer) {
      if (p.type === 'v' || p.visits > 0) { if (p.visits <= 1) s.add('new_visitors'); else s.add('returning_visitors'); }
      const hi = p.score >= sc.high_intent_threshold || (p.intentTs && p.intentTs > p.lastOrder);
      if (hi) s.add('high_intent');
      else if (p.score >= sc.interested_threshold || p.views >= seg.interested_min_product_views) s.add('interested');
    } else {
      if (p.orders === 1) s.add('first_time_buyers'); else s.add('repeat_buyers');
      if (p.spent >= seg.vip_min_spend || p.orders >= seg.vip_min_orders) s.add('vip');
      if (p.score >= sc.high_intent_threshold || (p.intentTs && p.intentTs > p.lastOrder)) s.add('high_intent');
    }
    if (p.cartAb) s.add('abandoned_cart');
    if (p.lastActive && now - p.lastActive > seg.inactive_days * DAY) { s.add('inactive'); s.delete('new_visitors'); }
    if (s.size) out.set(k, s);
  }

  // Persist, preserving "since" for unchanged memberships
  const prev = new Map(db.all('SELECT person_type, person_id, segment, since FROM segment_members').map((r) => [`${r.person_type}:${r.person_id}:${r.segment}`, r.since]));
  db.tx(() => {
    db.run('DELETE FROM segment_members');
    for (const [k, set] of out) {
      const [t, id] = [k.slice(0, 1), k.slice(2)];
      for (const sg of set) db.run('INSERT INTO segment_members(person_type,person_id,segment,since) VALUES(?,?,?,?)', t, id, sg, prev.get(`${t}:${id}:${sg}`) || now);
    }
  });
  return db.all('SELECT segment, COUNT(*) n FROM segment_members GROUP BY segment');
}

function summary() {
  const counts = Object.fromEntries(db.all('SELECT segment, COUNT(*) n FROM segment_members GROUP BY segment').map((r) => [r.segment, r.n]));
  const cust = Object.fromEntries(db.all("SELECT segment, COUNT(*) n FROM segment_members WHERE person_type='c' GROUP BY segment").map((r) => [r.segment, r.n]));
  const rev = Object.fromEntries(db.all("SELECT m.segment, SUM(o.total) r FROM segment_members m JOIN orders o ON o.customer_id=CAST(m.person_id AS INTEGER) AND o.status NOT IN ('cancelled','awaiting_payment') WHERE m.person_type='c' GROUP BY m.segment").map((r) => [r.segment, r.r]));
  return SEGMENTS.map(([key, label, rule]) => ({ key, label, rule, members: counts[key] || 0, identified_customers: cust[key] || 0, anonymous: (counts[key] || 0) - (cust[key] || 0), lifetime_revenue: rev[key] || 0 }));
}

module.exports = { SEGMENTS, compute, summary };
