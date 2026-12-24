'use strict';
// The designed order confirmation email. Mail apps ignore modern CSS, so: tables, inline styles, PNG/JPEG pictures only.
// The plain-text version (editable in the admin under Marketing) is always sent along with it.
const cfg = require('../config');
const db = require('../db');
const C = require('../crypto');
const S = require('./settings');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const SANS = "font-family:Helvetica,Arial,sans-serif", MONO = "font-family:'Courier New',Courier,monospace";
const label = (t) => `<div style="${MONO};font-size:12px;letter-spacing:1.4px;text-transform:uppercase;color:#1C5F6D;padding-bottom:6px">${t}</div>`;

const COPY = {
  order_confirmation: ['Thank you, {n}', 'We have your order and are getting it ready. We will tell you when it is on its way.'],
  order_packed: ['Your order is packed', 'Hi {n}, your order is packed and will leave our shop soon. We will tell you when it is on its way.'],
  order_shipped: ['Your order is on its way', 'Hi {n}, your order has been shipped and is coming to you.'],
  order_out_for_delivery: ['Out for delivery', 'Hi {n}, your order is out for delivery. Please keep your phone near you, the courier may call.'],
  order_delivered: ['Thank you, {n}', 'Your order has been delivered. We hope you love it. Tell us what you think, good or bad. It takes one minute.'],
  order_cancelled: ['Your order is cancelled', 'Hi {n}, this order has been cancelled. If you did not expect this, or if you already paid by card, reply to this email and we will help you.'],
};
const STEPS = [['order_confirmation', 'Confirmed'], ['order_packed', 'Packed'], ['order_shipped', 'Shipped'], ['order_out_for_delivery', 'Out for delivery'], ['order_delivered', 'Delivered']];
function progress(kind) {
  const at = STEPS.findIndex((s) => s[0] === kind); if (at < 0) return '';
  return `<tr><td style="padding:16px 30px 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${STEPS.map((s, i) => `<td width="20%" style="padding-right:${i < 4 ? 4 : 0}px"><div style="height:5px;line-height:5px;font-size:0;background:${i <= at ? '#1C5F6D' : '#D3E3E8'}">&nbsp;</div></td>`).join('')}</tr></table><div style="${SANS};font-size:14px;line-height:20px;color:#1C5F6D;padding-top:7px">Step ${at + 1} of 5: <b>${STEPS[at][1]}</b></div></td></tr>`;
}

function html(order, kind = 'order_confirmation') {
  const { origin, PAY_LABEL, feedbackUrl } = require('./automation'), shop = origin(), done = kind === 'order_delivered', off = kind === 'order_cancelled';
  const money = (n) => `${esc(order.currency)}&nbsp;${Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
  const read = (v) => { try { return v ? C.decrypt(v) || '' : ''; } catch { return ''; } };
  let addr = {}; try { addr = JSON.parse(read(order.ship_addr_enc) || '{}'); } catch { /* removed on request */ }
  const name = read(order.ship_name_enc), first = name.trim().split(/\s+/)[0] || 'there', phone = read(order.ship_phone_enc);
  const items = db.all('SELECT i.product_id, i.name, i.qty, i.price, p.brand, p.size_ml FROM order_items i LEFT JOIN products p ON p.id=i.product_id WHERE i.order_id=?', order.id);
  const date = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeStyle: 'short', timeZone: S.get('timezone') }).format(new Date(order.created_at));
  const cod = order.payment_method === 'cod', contact = cfg.SMTP_USER || (cfg.MAIL_FROM.match(/<([^>]+)>/) || [])[1] || '';
  const row = (l, v, big) => `<tr><td style="${SANS};font-size:${big ? 17 : 15}px;color:#12313B;padding:${big ? '12px' : '4px'} 0 4px;${big ? 'font-weight:bold;border-top:1px solid #C3D6DC' : ''}">${l}</td><td align="right" style="${SANS};font-size:${big ? 19 : 15}px;color:${big ? '#C80363' : '#12313B'};padding:${big ? '12px' : '4px'} 0 4px;${big ? 'font-weight:bold;border-top:1px solid #C3D6DC' : ''}">${v}</td></tr>`;

  const wait = require('./commerce').PREORDER.text;
  const [head, text] = (order.preorder && kind === 'order_confirmation' ? [COPY.order_confirmation[0], `Your pre-order is paid and confirmed. We are now getting your perfume for you. Delivery takes <b>${wait}</b>. We will tell you when it is on its way.`] : COPY[kind] || COPY.order_confirmation).map((t) => t.replace('{n}', esc(first)));
  const button = (url, t, bg, pad) => `<tr><td align="center" style="padding:${pad}"><table role="presentation" cellpadding="0" cellspacing="0"><tr><td bgcolor="${bg}"><a href="${esc(url)}" style="display:inline-block;padding:14px 30px;${SANS};font-size:16px;color:#FFFFFF;text-decoration:none">${t}</a></td></tr></table></td></tr>`;

  const itemRows = items.map((i) => `<tr>
<td width="84" valign="top" style="padding:14px 0;border-bottom:1px solid #E3ECEF"><img src="${shop}/share/${encodeURIComponent(i.product_id)}.jpg" width="68" alt="" style="display:block;width:68px;height:auto;border:0;background:#EEF4F6"></td>
<td valign="top" style="${SANS};font-size:16px;line-height:22px;color:#12313B;padding:14px 10px 14px 0;border-bottom:1px solid #E3ECEF"><b>${esc(i.name)}</b>${i.brand || i.size_ml ? `<br><span style="font-size:14px;color:#4C6A74">${[esc(i.brand), i.size_ml ? i.size_ml + ' ml' : ''].filter(Boolean).join(' &middot; ')}</span>` : ''}<br><span style="font-size:14px;color:#4C6A74">${i.qty} &times; ${money(i.price)}</span></td>
<td valign="top" align="right" style="${SANS};font-size:16px;line-height:22px;color:#12313B;padding:14px 0;border-bottom:1px solid #E3ECEF;white-space:nowrap">${money(i.qty * i.price)}</td></tr>`).join('');

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>Order ${esc(order.public_id)}</title></head>
<body style="margin:0;padding:0;background:#EAF1F3">
<div style="display:none;max-height:0;overflow:hidden">${kind === 'order_confirmation' ? `Order ${esc(order.public_id)}, total ${money(order.total)}. ${cod ? 'Pay in cash when it arrives.' : 'Paid by card.'}` : text}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#EAF1F3"><tr><td align="center" style="padding:24px 10px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#FFFFFF">
<tr><td align="center" bgcolor="#1B3744" style="padding:30px 20px"><a href="${shop}" style="text-decoration:none"><img src="${shop}/brand/mail-logo.png" width="280" alt="CEYLON DUSK" style="display:block;width:280px;max-width:100%;height:auto;border:0;color:#FFFFFF;${SANS};font-size:22px;letter-spacing:5px"></a></td></tr>
<tr><td style="padding:34px 30px 8px"><div style="${SANS};font-size:26px;line-height:32px;color:#1C5F6D">${head}</div>
<div style="${SANS};font-size:16px;line-height:24px;color:#12313B;padding-top:10px">${text}</div></td></tr>
${done ? button(feedbackUrl(order), '&#9733; Give your feedback', '#C80363', '16px 30px 10px') : ''}${progress(kind)}
<tr><td style="padding:18px 30px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#F3F8F9"><tr>
<td valign="top" width="50%" style="padding:16px 8px 16px 18px;${SANS};font-size:15px;line-height:21px;color:#12313B">${label('Order number')}<b>${esc(order.public_id)}</b></td>
<td valign="top" width="50%" style="padding:16px 18px 16px 8px;${SANS};font-size:15px;line-height:21px;color:#12313B">${label('Date')}${esc(date)}</td></tr></table></td></tr>
<tr><td style="padding:10px 30px 0">${label('Your items')}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #E3ECEF">${itemRows}</table></td></tr>
<tr><td style="padding:14px 30px 6px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">${row('Subtotal', money(order.subtotal))}${order.discount ? row('Discount', '&minus;' + money(order.discount)) : ''}${row('Delivery', order.shipping ? money(order.shipping) : 'Free')}${row('Total', money(order.total), true)}</table></td></tr>
<tr><td style="padding:18px 30px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td valign="top" width="50%" style="padding-right:10px;${SANS};font-size:15px;line-height:22px;color:#12313B">${label(done ? 'Delivered to' : 'Delivery address')}${[name, addr.line1, addr.city, addr.country, phone].filter(Boolean).map(esc).join('<br>')}</td>
<td valign="top" width="50%" style="padding-left:10px;${SANS};font-size:15px;line-height:22px;color:#12313B">${label('Payment')}${esc(PAY_LABEL[order.payment_method] || order.payment_method)}${cod && !done && !off ? `<br>Please keep ${money(order.total)} ready.` : ''}${order.preorder && !done && !off ? `<br>Pre-order: ${wait} delivery` : ''}</td></tr></table></td></tr>
${button(shop, done ? 'Shop again' : 'Visit our shop', '#1C5F6D', '14px 30px 30px')}
<tr><td align="center" bgcolor="#F3F8F9" style="padding:22px 30px;${SANS};font-size:14px;line-height:21px;color:#4C6A74">Something not right? Reply to this email with your order number${contact ? `, or write to <a href="mailto:${esc(contact)}" style="color:#1C5F6D">${esc(contact)}</a>` : ''}.<div style="font-family:Georgia,serif;font-style:italic;color:#1C5F6D;padding-top:12px">Where Arabian scents meet Sri Lankan cinnamon</div></td></tr>
</table></td></tr></table></body></html>`;
}
module.exports = { html };
