'use strict';
// Customer feedback. Only a buyer with a delivered order can write one (the link in the "delivered" email carries a signed
// token for that order), one per product per order. Nothing is shown in the shop until staff approve it. Staff cannot edit the words.
const db = require('../db');
const C = require('../crypto');
const crm = require('./crm');
const commerce = require('./commerce');
const cfg = require('../config');
const fs = require('fs');
const path = require('path');

const LINK_DAYS = 180;
const token = (order) => C.sign({ rv: order.public_id, exp: Date.now() + LINK_DAYS * 86400000 });
const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u0009\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);

function orderFor(tok) {
  const p = C.unsign(tok), o = p?.rv && db.get('SELECT * FROM orders WHERE public_id=?', p.rv);
  if (!o || !o.customer_id) throw crm.httpErr(403, 'This feedback link is not valid or has expired');
  if (o.status !== 'delivered') throw crm.httpErr(409, 'You can leave feedback after your order is delivered');
  return o;
}
function form(tok) {
  const o = orderFor(tok);
  const done = new Set(db.all('SELECT product_id FROM reviews WHERE order_pid=?', o.public_id).map((r) => r.product_id));
  const first = (o.ship_name_enc ? C.decrypt(o.ship_name_enc) || '' : '').trim().split(/\s+/)[0].slice(0, 40);
  const items = db.all('SELECT DISTINCT product_id, name FROM order_items WHERE order_id=?', o.id).map((i) => {
    const p = db.get('SELECT * FROM products WHERE id=?', i.product_id); const q = p && commerce.product(p);
    return { product_id: i.product_id, name: i.name, brand: q?.brand || '', image: q?.image || `/img/${i.product_id}.svg`, done: done.has(i.product_id) };
  });
  return { order_id: o.public_id, first_name: first, items };
}

// ---------- pictures ----------
// Kept apart from the shop's own uploads: a customer's picture has no public address until staff accept the feedback.
// Every picture is redrawn by the server, which also drops hidden data such as the place where it was taken.
const PHOTOS = 3, DIR = path.join(cfg.DATA_DIR, 'review-photos');
const NAME = /^[a-f0-9]{24}$/;
const fileOf = (name) => path.join(DIR, name + '.webp');
const isPicture = (b) => b.length > 12 && ((b[0] === 0xff && b[1] === 0xd8) || b.subarray(0, 4).toString('latin1') === '\x89PNG' || (b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP'));
async function addPhoto(tok, productId, buf) {
  const o = orderFor(tok);
  if (!db.get('SELECT 1 x FROM order_items WHERE order_id=? AND product_id=?', o.id, String(productId))) throw crm.httpErr(400, 'That product is not in this order');
  if (db.get('SELECT 1 x FROM reviews WHERE order_pid=? AND product_id=?', o.public_id, String(productId))) throw crm.httpErr(409, 'You have already sent your feedback for this. Thank you!');
  if (!Buffer.isBuffer(buf) || !isPicture(buf)) throw crm.httpErr(400, 'Please choose a JPG, PNG or WebP picture');
  if (db.get('SELECT COUNT(*) n FROM review_photos WHERE order_pid=?', o.public_id).n >= 30) throw crm.httpErr(429, 'Too many pictures for this order');
  const name = require('crypto').randomBytes(12).toString('hex'); fs.mkdirSync(DIR, { recursive: true });
  try { await require('sharp')(buf, { limitInputPixels: 60e6 }).rotate().resize(1400, 1400, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 }).toFile(fileOf(name)); } catch { fs.rmSync(fileOf(name), { force: true }); throw crm.httpErr(400, 'We could not read that picture. Please try another one.'); }
  db.run('INSERT INTO review_photos(name,order_pid,product_id,created_at) VALUES(?,?,?,?)', name, o.public_id, String(productId), Date.now());
  return name;
}
const photosOf = (id) => db.all('SELECT name FROM review_photos WHERE review_id=? ORDER BY created_at, rowid', id).map((x) => x.name);
function dropPhotos(names) { for (const n of names) { db.run('DELETE FROM review_photos WHERE name=?', n); fs.rmSync(fileOf(n), { force: true }); } }
function photoFile(name, staff) { // the file, or null when this person may not see it
  if (!NAME.test(name)) return null;
  const r = db.get('SELECT p.name, r.status FROM review_photos p LEFT JOIN reviews r ON r.id=p.review_id WHERE p.name=?', name);
  return r && (staff || r.status === 'approved') && fs.existsSync(fileOf(name)) ? fileOf(name) : null;
}
function remove(id) { const r = db.get('SELECT id FROM reviews WHERE id=?', id); if (!r) return false; dropPhotos(photosOf(id)); db.run('DELETE FROM reviews WHERE id=?', id); return true; }
function removeCustomer(customerId) { for (const r of db.all('SELECT id FROM reviews WHERE customer_id=?', customerId)) remove(r.id); }
// pictures chosen on the form but never sent
const cleanPhotos = (now = Date.now()) => { const old = db.all('SELECT name FROM review_photos WHERE review_id IS NULL AND created_at<?', now - 86400000).map((x) => x.name); dropPhotos(old); return old.length; };

function submit(b) {
  const o = orderFor(b.t), bought = new Set(db.all('SELECT product_id FROM order_items WHERE order_id=?', o.id).map((i) => i.product_id));
  const name = clean(b.name, 40).replace(/\n/g, ' '); if (!name) throw crm.httpErr(400, 'Please write the name to show');
  const list = Array.isArray(b.reviews) ? b.reviews.slice(0, 50) : []; if (!list.length) throw crm.httpErr(400, 'Please choose a star rating');
  for (const r of list) {
    if (!bought.has(r?.product_id)) throw crm.httpErr(400, 'That product is not in this order');
    if (!Number.isInteger(r.rating) || r.rating < 1 || r.rating > 5) throw crm.httpErr(400, 'Please choose 1 to 5 stars');
  }
  let saved = 0;
  db.tx(() => { for (const r of list) { const x = db.run("INSERT OR IGNORE INTO reviews(order_pid,customer_id,product_id,name,rating,body,status,created_at) VALUES(?,?,?,?,?,?,'pending',?)", o.public_id, o.customer_id, r.product_id, name, r.rating, clean(r.text, 1000), Date.now()); if (!x.changes) continue; saved++;
    for (const n of (Array.isArray(r.photos) ? r.photos : []).filter((n) => NAME.test(n)).slice(0, PHOTOS)) db.run('UPDATE review_photos SET review_id=? WHERE name=? AND order_pid=? AND product_id=? AND review_id IS NULL', x.lastInsertRowid, n, o.public_id, r.product_id); } });
  if (!saved) throw crm.httpErr(409, 'You have already sent your feedback for this. Thank you!');
  return saved;
}

const pub = (r) => ({ name: r.name, rating: r.rating, text: r.body, date: r.created_at, photos: photosOf(r.id).map((n) => `/review-photo/${n}.webp`) });
function forProduct(id) { // approved only
  const s = db.get("SELECT COUNT(*) n, AVG(rating) a FROM reviews WHERE product_id=? AND status='approved'", id);
  return { count: s.n, average: s.n ? Math.round(s.a * 10) / 10 : null, list: db.all("SELECT * FROM reviews WHERE product_id=? AND status='approved' ORDER BY created_at DESC LIMIT 30", id).map(pub) };
}
const latest = (n = 3) => db.all("SELECT r.*, p.name product, p.id pid FROM reviews r JOIN products p ON p.id=r.product_id AND p.active=1 WHERE r.status='approved' AND r.body<>'' ORDER BY r.created_at DESC LIMIT ?", n).map((r) => ({ ...pub(r), product: r.product, product_id: r.pid }));

module.exports = { PHOTOS, addPhoto, photosOf, dropPhotos, photoFile, remove, removeCustomer, cleanPhotos, token, form, submit, forProduct, latest };
