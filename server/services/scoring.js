'use strict';
const db = require('../db');
const S = require('./settings');

const DAY = 86400000;
const decayFactor = (fromTs, now, halfLifeDays) => Math.pow(0.5, Math.max(0, now - fromTs) / (halfLifeDays * DAY));

function productRow(id) { return id ? db.get('SELECT * FROM products WHERE id=?', id) : null; }
const parse = (j) => { try { return JSON.parse(j || '[]'); } catch { return []; } };

function bump(ownerType, ownerId, w, now, hl) {
  const r = db.get('SELECT score, updated_at FROM interest WHERE owner_type=? AND owner_id=?', ownerType, String(ownerId));
  const s = Math.max(0, (r ? r.score * decayFactor(r.updated_at, now, hl) : 0) + w);
  db.run('INSERT INTO interest(owner_type,owner_id,score,updated_at) VALUES(?,?,?,?) ON CONFLICT(owner_type,owner_id) DO UPDATE SET score=excluded.score, updated_at=excluded.updated_at', ownerType, String(ownerId), s, now);
}
function bumpAff(ownerType, ownerId, dim, key, w, now, hl) {
  if (!key) return;
  const r = db.get('SELECT score, updated_at FROM affinities WHERE owner_type=? AND owner_id=? AND dim=? AND key=?', ownerType, String(ownerId), dim, key);
  const s = (r ? r.score * decayFactor(r.updated_at, now, hl) : 0) + w;
  db.run('INSERT INTO affinities(owner_type,owner_id,dim,key,score,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(owner_type,owner_id,dim,key) DO UPDATE SET score=excluded.score, updated_at=excluded.updated_at', ownerType, String(ownerId), dim, key, s, now);
}

// owners: [['v', visitorId], ['c', customerId]]
function apply(owners, name, { productId = null, weightKey = null, keywords = null } = {}) {
  const cfg = S.get('scoring');
  const w = cfg.weights[weightKey || name];
  if (!w) return;
  const now = Date.now(), hl = cfg.half_life_days;
  for (const [t, id] of owners) {
    bump(t, id, w, now, hl);
    const p = productRow(productId);
    const m = cfg.affinity_multiplier;
    if (p) {
      bumpAff(t, id, 'category', p.category, w * m.category, now, hl);
      bumpAff(t, id, 'family', p.family, w * m.family, now, hl);
      bumpAff(t, id, 'brand', p.brand, w * m.brand, now, hl);
      for (const n of [...parse(p.top_notes), ...parse(p.heart_notes), ...parse(p.base_notes)]) bumpAff(t, id, 'note', n, w * m.note, now, hl);
    }
    if (keywords) for (const [dim, key] of keywords) bumpAff(t, id, dim, key, w * (m[dim] || 1), now, hl);
  }
}

// Current (decayed) score
function score(ownerType, ownerId) {
  const cfg = S.get('scoring');
  const r = db.get('SELECT score, updated_at FROM interest WHERE owner_type=? AND owner_id=?', ownerType, String(ownerId));
  return r ? r.score * decayFactor(r.updated_at, Date.now(), cfg.half_life_days) : 0;
}
function topAffinities(ownerType, ownerId, dim, n = 5) {
  const cfg = S.get('scoring'), now = Date.now();
  return db.all('SELECT key, score, updated_at FROM affinities WHERE owner_type=? AND owner_id=? AND dim=?', ownerType, String(ownerId), dim)
    .map((r) => ({ key: r.key, score: +(r.score * decayFactor(r.updated_at, now, cfg.half_life_days)).toFixed(2) }))
    .filter((r) => r.score > 0.05).sort((a, b) => b.score - a.score).slice(0, n);
}
// Merge anonymous visitor interest into a customer (called only when linking is permitted)
function mergeOwner(fromType, fromId, toType, toId) {
  const cfg = S.get('scoring'), now = Date.now(), hl = cfg.half_life_days;
  const sc = score(fromType, fromId);
  if (sc > 0) bump(toType, toId, sc, now, hl);
  for (const r of db.all('SELECT dim,key,score,updated_at FROM affinities WHERE owner_type=? AND owner_id=?', fromType, String(fromId))) {
    bumpAff(toType, toId, r.dim, r.key, r.score * decayFactor(r.updated_at, now, hl), now, hl);
  }
}
// Keyword -> affinity mapping for searches
function keywordAffinities(q) {
  const toks = String(q || '').toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 2);
  if (!toks.length) return [];
  const out = new Set();
  for (const p of db.all('SELECT category, family, brand, top_notes, heart_notes, base_notes FROM products WHERE active=1')) {
    const dims = [['category', p.category], ['family', p.family], ['brand', p.brand]];
    for (const n of [...parse(p.top_notes), ...parse(p.heart_notes), ...parse(p.base_notes)]) dims.push(['note', n]);
    for (const [d, k] of dims) if (k && toks.some((t) => k.toLowerCase().includes(t))) out.add(d + '|' + k);
  }
  return [...out].slice(0, 6).map((s) => s.split('|'));
}

module.exports = { apply, score, topAffinities, mergeOwner, keywordAffinities };
