'use strict';
// Link previews (WhatsApp, Instagram, Facebook, Telegram, iMessage...). Those apps do not run the page's script, so the
// product's photo, name and price must already be in the HTML the server sends. The photo is served as a small JPEG, which every app can show.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const cfg = require('../config');
const db = require('../db');
const commerce = require('./commerce');
const { origin } = require('./automation');

const PUB = path.join(__dirname, '..', '..', 'public');
const SHOP_CARD = path.join(PUB, 'brand', 'link-card.png'); // a new file name makes the apps fetch the new picture
const DIR = path.join(cfg.DATA_DIR, 'share');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const find = (id) => { const p = db.get('SELECT * FROM products WHERE id=? AND active=1', String(id)); return p ? commerce.product(p) : null; };

// The picture's file on this server, or null when it lives elsewhere. Full links to our own address count as local.
function localFile(url) {
  let p = url;
  if (/^https:/.test(url)) { try { const u = new URL(url); if (![origin(), process.env.RENDER_EXTERNAL_URL].filter(Boolean).some((o) => new URL(o).host === u.host)) return null; p = u.pathname; } catch { return null; } }
  for (const [prefix, dir] of [['/uploads/', path.join(cfg.DATA_DIR, 'uploads')], ['/brand/', path.join(PUB, 'brand')]]) {
    if (!p.startsWith(prefix)) continue;
    const f = path.resolve(dir, '.' + path.posix.normalize('/' + p.slice(prefix.length)));
    return f.startsWith(dir + path.sep) && fs.existsSync(f) ? f : null;
  }
  return null;
}
const versionOf = (s) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 12); // a new photo gets a new address, so apps do not show the old one

function imageFor(p) {
  const u = p.image;
  if (/^https:/.test(u) && !localFile(u)) return u; // hosted elsewhere: the app fetches it directly
  return `${origin()}/share/${localFile(u) ? encodeURIComponent(p.id) : '_shop'}.jpg?v=${versionOf(localFile(u) ? u : 'link-card')}`;
}
async function jpeg(id) { // -> path of the JPEG
  const p = id === '_shop' ? null : find(id); const src = (p && localFile(p.image)) || SHOP_CARD;
  const out = path.join(DIR, versionOf(src + fs.statSync(src).mtimeMs) + '.jpg');
  if (!fs.existsSync(out)) {
    fs.mkdirSync(DIR, { recursive: true });
    const tmp = `${out}.${process.pid}.${Date.now()}.tmp`;
    await require('sharp')(src, { limitInputPixels: 60e6 }).rotate().resize(1000, 1000, { fit: 'inside', withoutEnlargement: true }).flatten({ background: '#ffffff' }).jpeg({ quality: 78, mozjpeg: true }).toFile(tmp);
    fs.renameSync(tmp, out);
  }
  return out;
}

const pages = {}; const page = (f) => (pages[f] ??= fs.readFileSync(path.join(PUB, 'store', f), 'utf8'));
function withTags(html, { title, desc, image, url, type, price, currency }) {
  const m = (k, v, a = 'property') => (v === undefined ? '' : `<meta ${a}="${k}" content="${esc(v)}">`);
  const tags = m('description', desc, 'name') + m('og:site_name', 'Ceylon Dusk') + m('og:type', type) + m('og:title', title) + m('og:description', desc) + m('og:url', url) + m('og:image', image) + m('og:image:alt', title)
    + m('product:price:amount', price) + m('product:price:currency', currency) + m('twitter:card', 'summary_large_image', 'name') + m('twitter:title', title, 'name') + m('twitter:description', desc, 'name') + m('twitter:image', image, 'name');
  return html.replace(/<title>[^<]*<\/title>/, () => `<title>${esc(title)} · Ceylon Dusk</title>${tags}`);
}
function productPage(id) {
  const p = find(id); if (!p) return page('product.html');
  const price = `${p.currency} ${Number(p.price).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
  const about = String(p.description || '').replace(/\s+/g, ' ').trim();
  return withTags(page('product.html'), { title: p.name.toLowerCase().includes(String(p.brand).toLowerCase()) ? p.name : `${p.name} by ${p.brand}`, type: 'product', price: p.price, currency: p.currency, image: imageFor(p), url: `${origin()}/product/${encodeURIComponent(p.id)}`,
    desc: [price, `${p.size_ml} ml`, p.in_stock ? '' : 'Sold out'].filter(Boolean).join(' · ') + (about ? `. ${about.length > 140 ? about.slice(0, 139).trimEnd() + '…' : about}` : '') });
}
const homePage = () => withTags(page('index.html'), { title: 'Perfumes', type: 'website', url: origin() + '/', image: `${origin()}/share/_shop.jpg?v=${versionOf('link-card')}`, desc: 'Where Arabian scents meet Sri Lankan cinnamon. Perfumes delivered across Sri Lanka.' });
module.exports = { productPage, homePage, jpeg };
