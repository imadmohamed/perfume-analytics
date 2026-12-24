'use strict';
// Tells the owners when a perfume is almost gone. One email per person each time the stock falls to the limit;
// it can ring again only after the stock has gone back above the limit.
const db = require('../db');
const S = require('./settings');

const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const auto = () => require('./automation');
const people = (list) => [...new Set((Array.isArray(list) ? list : []).map((e) => String(e).trim().toLowerCase()).filter((e) => EMAIL.test(e)))].slice(0, 10);

function compose(p, stock) {
  const { template, render, origin } = auto(), t = template('stock_low', 'email');
  const v = { product_name: `${p.brand ? p.brand + ' ' : ''}${p.name}`, size: p.size_ml ? `${p.size_ml} ml` : '', stock: Math.max(0, stock), stock_line: stock > 0 ? `only ${stock} left in stock` : 'sold out, 0 left', product_url: `${origin()}/product/${p.id}`, shop_name: 'Ceylon Dusk' };
  const subject = render(t.subject, v), text = render(t.body, v), shop = origin(), F = 'font-family:Inter Tight,Inter,Helvetica,Arial,sans-serif';
  const pic = `${shop}/share/${encodeURIComponent(p.id)}.jpg`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#F5EFE6"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#F5EFE6"><tr><td align="center" style="padding:24px 10px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#FFFFFF">
<tr><td align="center" bgcolor="#23211C" style="padding:26px 20px"><img src="${shop}/brand/mail-logo-dusk.png" width="200" alt="CEYLON DUSK" style="display:block;width:200px;max-width:100%;height:auto;border:0;color:#FFFFFF;${F};font-size:22px;letter-spacing:5px"></td></tr>
<tr><td style="padding:28px 30px 6px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td width="112" valign="top"><img src="${pic}" width="96" alt="" style="display:block;width:96px;height:auto;border:0;background:#F5EFE6"></td>
<td valign="top" style="${F};color:#23211C;font-size:16px;line-height:23px"><b style="font-size:20px;line-height:26px;color:#5F452B">${esc(v.product_name)}</b><br>${esc(v.size)}
<div style="padding-top:12px;font-size:16px">Stock <b style="font-size:30px;line-height:34px;color:#5F452B;padding-left:6px">${v.stock}</b></div></td></tr></table></td></tr>
<tr><td style="padding:16px 30px 30px;${F};font-size:16px;line-height:25px;color:#23211C">${esc(text).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" style="color:#5F452B">$1</a>').replace(/\n/g, '<br>')}</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, text, html };
}

function check() { // stocked perfumes on sale only: pre-order ones have no stock, hidden ones are not being sold
  const a = S.get('stock_alert'), to = people(a.emails), at = +a.alert_at;
  db.run('UPDATE products SET low_alerted=0 WHERE low_alerted=1 AND stock>?', at);
  if (!to.length) return 0;
  let n = 0;
  for (const p of db.all('SELECT id, stock FROM products WHERE active=1 AND preorder=0 AND low_alerted=0 AND stock<=?', at)) {
    db.run('UPDATE products SET low_alerted=1 WHERE id=?', p.id);
    for (const e of to) { db.run("INSERT INTO stock_mails(ts,product_id,stock,email,status,tries) VALUES(?,?,?,?,'queued',0)", Date.now(), p.id, p.stock, e); n++; }
  }
  return n;
}
async function send() {
  let n = 0;
  if (!auto().mailReady()) return n; // waits until the mailbox is connected
  for (const m of db.all("SELECT * FROM stock_mails WHERE status='queued' ORDER BY id LIMIT 30")) {
    if (!db.run("UPDATE stock_mails SET status='sending' WHERE id=? AND status='queued'", m.id).changes) continue;
    const p = db.get('SELECT * FROM products WHERE id=?', m.product_id);
    if (!p) { db.run("UPDATE stock_mails SET status='skipped' WHERE id=?", m.id); continue; }
    try { const x = compose(p, m.stock); await auto().deliver('email', m.email, x.subject, x.text, x.html); db.run("UPDATE stock_mails SET status='sent', ts=? WHERE id=?", Date.now(), m.id); n++; }
    catch (e) { db.run('UPDATE stock_mails SET status=?, tries=tries+1, error=? WHERE id=?', m.tries >= 4 ? 'failed' : 'queued', String(e.message).slice(0, 200), m.id); }
  }
  return n;
}
const recent = () => db.all('SELECT m.ts, m.stock, m.email, m.status, m.error, COALESCE(p.name, m.product_id) product FROM stock_mails m LEFT JOIN products p ON p.id=m.product_id ORDER BY m.id DESC LIMIT 12');
module.exports = { check, send, recent, people, compose, EMAIL };
