'use strict';
// PayHere hosted checkout. The buyer types the card on PayHere's own page; this site never sees it.
// An order is "awaiting_payment" until PayHere's signed server-to-server notice says it is paid. The browser's return is never trusted.
const crypto = require('crypto');
const cfg = require('../config');
const db = require('../db');
const C = require('../crypto');

const md5 = (s) => crypto.createHash('md5').update(s).digest('hex').toUpperCase();
const enabled = () => !!(cfg.PAYHERE_MERCHANT_ID && cfg.PAYHERE_MERCHANT_SECRET);
const actionUrl = () => (cfg.PAYHERE_SANDBOX ? 'https://sandbox.payhere.lk/pay/checkout' : 'https://www.payhere.lk/pay/checkout');
const money = (n) => Number(n).toFixed(2);

function form(order, origin, token) {
  const c = db.get('SELECT email_enc FROM customers WHERE id=?', order.customer_id), a = JSON.parse(C.decrypt(order.ship_addr_enc) || '{}');
  const [first, ...rest] = (C.decrypt(order.ship_name_enc) || 'Customer').trim().split(/\s+/);
  const page = `${origin}/order/${order.public_id}?t=${encodeURIComponent(token)}`, amount = money(order.total);
  return { action: actionUrl(), fields: {
    merchant_id: cfg.PAYHERE_MERCHANT_ID, return_url: page + '&pay=return', cancel_url: page + '&pay=cancel', notify_url: `${origin}/api/store/payhere/notify`,
    first_name: first, last_name: rest.join(' ') || first, email: c?.email_enc ? C.decrypt(c.email_enc) : '', phone: C.decrypt(order.ship_phone_enc) || '',
    address: a.line1 || '', city: a.city || '', country: a.country || 'Sri Lanka', order_id: order.public_id,
    items: db.all('SELECT name, qty FROM order_items WHERE order_id=?', order.id).map((i) => `${i.qty} x ${i.name}`).join(', ').slice(0, 250),
    currency: order.currency, amount, hash: md5(cfg.PAYHERE_MERCHANT_ID + order.public_id + amount + order.currency + md5(cfg.PAYHERE_MERCHANT_SECRET)),
  } };
}

// Returns { ok, paid } where paid is the order row the first time it becomes paid.
function notify(b) {
  if (!enabled()) return { ok: false };
  const f = (k) => String(b?.[k] ?? '');
  const want = md5(f('merchant_id') + f('order_id') + f('payhere_amount') + f('payhere_currency') + f('status_code') + md5(cfg.PAYHERE_MERCHANT_SECRET));
  const got = f('md5sig').toUpperCase();
  if (f('merchant_id') !== cfg.PAYHERE_MERCHANT_ID || got.length !== want.length || !crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want))) return { ok: false };
  return db.tx(() => {
    const o = db.get("SELECT * FROM orders WHERE public_id=? AND payment_method='card_hosted'", f('order_id')); if (!o) return { ok: false };
    const code = f('status_code'), ref = f('payment_id').slice(0, 60);
    if (code === '2') {
      if (f('payhere_amount') !== money(o.total) || f('payhere_currency') !== o.currency) { db.run("UPDATE orders SET payment_status='wrong_amount', payment_ref=? WHERE id=?", ref, o.id); return { ok: true }; }
      if (o.payment_status === 'paid') return { ok: true }; // PayHere may repeat a notice
      db.run("UPDATE orders SET payment_status='paid', payment_ref=?, paid_at=? WHERE id=?", ref, Date.now(), o.id);
      if (o.status !== 'awaiting_payment') { db.run("UPDATE orders SET payment_status='paid_after_cancel' WHERE id=?", o.id); return { ok: true }; } // money arrived for a cancelled order: staff must refund
      db.run("UPDATE orders SET status='confirmed' WHERE id=?", o.id);
      return { ok: true, paid: db.get('SELECT * FROM orders WHERE id=?', o.id) };
    }
    if (code === '-3') db.run("UPDATE orders SET payment_status='chargedback' WHERE id=?", o.id);
    else if (o.payment_status !== 'paid') db.run('UPDATE orders SET payment_status=? WHERE id=?', { 0: 'pending', '-1': 'cancelled', '-2': 'failed' }[code] || 'unknown', o.id);
    return { ok: true };
  });
}

// Unpaid card orders hold stock. After an hour the goods go back on the shelf (a payment still "pending" at the bank gets a day).
function expireUnpaid(now = Date.now()) {
  let n = 0;
  for (const o of db.all("SELECT id, payment_status, created_at FROM orders WHERE status='awaiting_payment' AND created_at<?", now - 3600000)) {
    if (o.payment_status === 'pending' && o.created_at > now - 86400000) continue;
    db.tx(() => {
      if (!db.run("UPDATE orders SET status='cancelled' WHERE id=? AND status='awaiting_payment'", o.id).changes) return;
      for (const i of db.all('SELECT product_id, qty FROM order_items WHERE order_id=? AND preorder=0', o.id)) db.run('UPDATE products SET stock=stock+? WHERE id=?', i.qty, i.product_id);
      n++;
    });
  }
  return n;
}
module.exports = { enabled, form, notify, expireUnpaid, md5 };
