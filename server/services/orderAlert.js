'use strict';
// Tells the owner by email that a new order came in: at once for cash on delivery, after the payment is confirmed for card.
const db = require('../db');
const C = require('../crypto');
const S = require('./settings');
const { people, EMAIL } = require('./stockAlert');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const auto = () => require('./automation');
const read = (v) => { try { return v ? C.decrypt(v) || '' : ''; } catch { return ''; } };

function compose(o) {
  const money = (n) => `${o.currency} ${Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 })}`, shop = auto().origin(), F = 'font-family:Inter Tight,Inter,Helvetica,Arial,sans-serif';
  const items = db.all('SELECT product_id, name, qty, price FROM order_items WHERE order_id=?', o.id);
  let a = {}; try { a = JSON.parse(read(o.ship_addr_enc) || '{}'); } catch { /* removed on request */ }
  const name = read(o.ship_name_enc), phone = read(o.ship_phone_enc), cod = o.payment_method === 'cod';
  const pay = cod ? `Cash on delivery. Collect ${money(o.total)}` : 'Paid by card';
  const when = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: S.get('timezone') }).format(new Date(o.created_at));
  const subject = `New order: ${money(o.total)}, ${items.map((i) => `${i.qty} x ${i.name}`).join(', ').slice(0, 90)}`;
  const next = o.preorder ? `This order has a perfume we do not keep in stock. Call the customer first, then get the bottle. Delivery is promised in ${require('./commerce').PREORDER.text}.` : 'Open Orders in the admin to see the full address, then pack it and set the status to Packed.';
  const rows = [['Order', o.public_id], ['Time', when], ['Payment', pay], ['Customer', name], ['Phone', phone], ['District', a.city]].filter((r) => r[1]);
  const text = `New order on Ceylon Dusk\n\n${items.map((i) => `- ${i.qty} x ${i.name}: ${money(i.qty * i.price)}`).join('\n')}\nDelivery: ${o.shipping ? money(o.shipping) : 'Free'}\nTOTAL: ${money(o.total)}\n\n${rows.map((r) => r.join(': ')).join('\n')}\n\n${next}`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#F5EFE6"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#F5EFE6"><tr><td align="center" style="padding:24px 10px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#FFFFFF">
<tr><td align="center" bgcolor="#23211C" style="padding:24px 20px"><img src="${shop}/brand/mail-logo-dusk.png" width="220" alt="CEYLON DUSK" style="display:block;width:220px;max-width:100%;height:auto;border:0;color:#FFFFFF;${F};font-size:22px;letter-spacing:5px"></td></tr>
<tr><td style="padding:28px 30px 10px;${F};color:#23211C"><div style="font-size:24px;line-height:30px;color:#5F452B">New order${o.preorder ? ` (${require('./commerce').PREORDER.text})` : ''}</div><div style="font-size:30px;line-height:38px;font-weight:bold;color:#5F452B;padding-top:4px">${esc(money(o.total))}</div></td></tr>
<tr><td style="padding:6px 30px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #E6DBCA">${items.map((i) => `<tr><td width="74" style="padding:12px 0;border-bottom:1px solid #E6DBCA"><img src="${shop}/share/${encodeURIComponent(i.product_id)}.jpg" width="60" alt="" style="display:block;width:60px;height:auto;border:0;background:#F5EFE6"></td><td style="${F};font-size:16px;line-height:22px;color:#23211C;padding:12px 8px 12px 0;border-bottom:1px solid #E6DBCA"><b>${i.qty} &times; ${esc(i.name)}</b></td><td align="right" style="${F};font-size:16px;color:#23211C;padding:12px 0;border-bottom:1px solid #E6DBCA;white-space:nowrap">${esc(money(i.qty * i.price))}</td></tr>`).join('')}</table></td></tr>
<tr><td style="padding:12px 30px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows.map(([l, v]) => `<tr><td width="100" valign="top" style="${F};font-size:15px;line-height:22px;color:#4B463F;padding:4px 0">${l}</td><td style="${F};font-size:16px;line-height:22px;color:#23211C;padding:4px 0">${l === 'Phone' ? `<a href="tel:${esc(String(v).replace(/[^\d+]/g, ''))}" style="color:#5F452B;font-weight:bold">${esc(v)}</a>` : esc(v)}</td></tr>`).join('')}</table></td></tr>
<tr><td style="padding:8px 30px 30px;${F};font-size:15px;line-height:23px;color:#23211C">${esc(next)}</td></tr></table></td></tr></table></body></html>`;
  return { subject, text, html };
}
function queue(order) { // the pair (order, address) is unique, so a repeated payment notice cannot send it twice
  for (const e of people(S.get('order_alert').emails)) db.run("INSERT OR IGNORE INTO order_alerts(ts,order_id,email,status,tries) VALUES(?,?,?,'queued',0)", Date.now(), order.id, e);
}
async function send() {
  let n = 0;
  if (!auto().mailReady()) return n;
  for (const m of db.all("SELECT * FROM order_alerts WHERE status='queued' ORDER BY id LIMIT 30")) {
    if (!db.run("UPDATE order_alerts SET status='sending' WHERE id=? AND status='queued'", m.id).changes) continue;
    try { const x = compose(db.get('SELECT * FROM orders WHERE id=?', m.order_id)); await auto().deliver('email', m.email, x.subject, x.text, x.html); db.run("UPDATE order_alerts SET status='sent', ts=? WHERE id=?", Date.now(), m.id); n++; }
    catch (e) { db.run('UPDATE order_alerts SET status=?, tries=tries+1, error=? WHERE id=?', m.tries >= 9 ? 'failed' : 'queued', String(e.message).slice(0, 200), m.id); }
  }
  return n;
}
const recent = () => db.all('SELECT m.ts, m.email, m.status, m.error, o.public_id order_id FROM order_alerts m JOIN orders o ON o.id=m.order_id ORDER BY m.id DESC LIMIT 8');
module.exports = { compose, queue, send, recent, EMAIL };
