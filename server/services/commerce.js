'use strict';
const db = require('../db');
const C = require('../crypto');
const cfg = require('../config');
const S = require('./settings');
const scoring = require('./scoring');
const payhere = require('./payhere');

const BASKET = 'pa_basket'; // strictly-necessary cookie: keeps the cart/wishlist across pages. Contains a random id only.
const parse = (j) => { try { return JSON.parse(j || '[]'); } catch { return []; } };

function ensureBasket(req, res) {
  let id = req.cookies?.[BASKET];
  if (!id || !/^[A-Za-z0-9_-]{16,64}$/.test(id)) {
    id = C.token(18);
    res.cookie(BASKET, id, { httpOnly: true, sameSite: 'lax', secure: cfg.SECURE_COOKIES, maxAge: 90 * 86400000, path: '/' });
  }
  return id;
}
function newBasket(res) {
  const id = C.token(18);
  res.cookie(BASKET, id, { httpOnly: true, sameSite: 'lax', secure: cfg.SECURE_COOKIES, maxAge: 90 * 86400000, path: '/' });
  return id;
}

const galleryOf = (p) => { const a = parse(p.images).filter((x) => typeof x === 'string'); if (!a.length && p.image_url) a.push(p.image_url); return a.length ? a : [`/img/${p.id}.svg`]; };
// "preorder" perfumes are ordered like every other one, but we get the bottle after the order: no shelf stock, 10 to 15 days to deliver.
// Buyers never read the word pre-order (owner's wish, 26 Dec 2026): they only see the delivery time.
const PREORDER = { text: '10 to 15 days', max_days: 15 };
const product = (p) => p && ({
  preorder: !!p.preorder, delivery: p.preorder ? PREORDER.text : '',
  id: p.id, sku: p.sku, name: p.name, brand: p.brand, category: p.category, gender: p.gender, family: p.family,
  notes: { top: parse(p.top_notes), heart: parse(p.heart_notes), base: parse(p.base_notes) },
  price: p.price, currency: p.currency, size_ml: p.size_ml, stock: p.stock, low: !p.preorder && p.stock > 0 && p.stock <= S.get('stock_alert').low_tag_at, in_stock: !!p.preorder || p.stock > 0, hue: p.hue, description: p.description, image: galleryOf(p)[0], images: galleryOf(p),
});

// Sri Lanka delivery rules (LKR)
const FREE_DELIVERY_OVER = 40000, DELIVERY_FEE = 500;
const DISTRICTS = ['Ampara', 'Anuradhapura', 'Badulla', 'Batticaloa', 'Colombo', 'Galle', 'Gampaha', 'Hambantota', 'Jaffna', 'Kalutara', 'Kandy', 'Kegalle', 'Kilinochchi', 'Kurunegala', 'Mannar', 'Matale', 'Matara', 'Monaragala', 'Mullaitivu', 'Nuwara Eliya', 'Polonnaruwa', 'Puttalam', 'Ratnapura', 'Trincomalee', 'Vavuniya']; // the 25 districts of Sri Lanka; checkout shows the same list
const DELIVERY_DAYS = 2, RETURN_DAYS = 5; // working days to deliver a perfume in stock; days a buyer has to ask for a return
const toLkr = (aed) => Math.round((aed * 80) / 100) * 100; // demo catalogue was written in AED; about 80 LKR per AED

function cartView(cartId) {
  const cart = db.get('SELECT * FROM carts WHERE id=?', cartId);
  const items = cart ? db.all(`SELECT i.product_id, i.qty, i.price, p.name, p.brand, CASE WHEN p.preorder THEN 10 ELSE p.stock END stock, p.preorder, p.hue, p.currency, p.image_url, p.images FROM cart_items i JOIN products p ON p.id=i.product_id WHERE i.cart_id=? ORDER BY i.added_at`, cartId) : [];
  const subtotal = items.reduce((a, x) => a + x.qty * x.price, 0);
  const shipping = items.length ? (subtotal >= FREE_DELIVERY_OVER ? 0 : DELIVERY_FEE) : 0;
  return {
    preorder: items.some((x) => x.preorder), preorder_time: PREORDER.text,
    id: cartId, status: cart?.status || 'open', currency: S.get('currency'),
    items: items.map((x) => ({ ...x, line: x.qty * x.price, image: galleryOf({ id: x.product_id, images: x.images, image_url: x.image_url })[0] })),
    count: items.reduce((a, x) => a + x.qty, 0), subtotal, shipping, total: subtotal + shipping, free_delivery_over: FREE_DELIVERY_OVER,
  };
}

function touchCart(cartId, { visitorId, customerId }) {
  let cart = db.get('SELECT * FROM carts WHERE id=?', cartId);
  const now = Date.now();
  if (!cart) {
    db.run('INSERT INTO carts(id,visitor_id,customer_id,status,created_at,updated_at,recovery_token) VALUES(?,?,?,?,?,?,?)', cartId, visitorId || null, customerId || null, 'open', now, now, C.token(16));
  } else {
    db.run("UPDATE carts SET updated_at=?, status='open', abandoned_at=NULL, visitor_id=COALESCE(?,visitor_id), customer_id=COALESCE(?,customer_id) WHERE id=?", now, visitorId || null, customerId || null, cartId);
  }
  return db.get('SELECT * FROM carts WHERE id=?', cartId);
}

// Personalised recommendations from decayed fragrance-family / note / category affinities.
function recommend(owners, n = 4, excludeIds = []) {
  const prods = db.all('SELECT * FROM products WHERE active=1 AND stock>0 AND preorder=0');
  const aff = new Map();
  for (const [t, id] of owners) for (const dim of ['family', 'category', 'brand', 'note']) for (const a of scoring.topAffinities(t, id, dim, 12)) aff.set(dim + '|' + a.key, (aff.get(dim + '|' + a.key) || 0) + a.score);
  const sold = new Map(db.all('SELECT product_id, SUM(qty) q FROM order_items GROUP BY product_id').map((r) => [r.product_id, r.q]));
  const ranked = prods.filter((p) => !excludeIds.includes(p.id)).map((p) => {
    let s = (aff.get('family|' + p.family) || 0) + (aff.get('category|' + p.category) || 0) + (aff.get('brand|' + p.brand) || 0);
    for (const note of [...parse(p.top_notes), ...parse(p.heart_notes), ...parse(p.base_notes)]) s += (aff.get('note|' + note) || 0) * 0.5;
    return { p, s, pop: sold.get(p.id) || 0 };
  });
  const personal = aff.size > 0;
  ranked.sort((a, b) => (personal ? b.s - a.s : 0) || b.pop - a.pop || a.p.name.localeCompare(b.p.name));
  return { personalised: personal && ranked[0]?.s > 0, items: ranked.slice(0, n).map((r) => product(r.p)) };
}


// One-time upgrade of a database created before the shop moved to Sri Lanka (AED -> LKR, Dubai -> Colombo).
// Only the demo products are converted; products the owner added keep the price they typed.
function localiseToSriLanka() {
  if (db.get("SELECT 1 x FROM settings WHERE key='lk_localised'")) return;
  const cur = db.get("SELECT value FROM settings WHERE key='currency'");
  if (cur && JSON.parse(cur.value) === 'AED') db.run('UPDATE settings SET value=? WHERE key=?', JSON.stringify('LKR'), 'currency');
  const tz = db.get("SELECT value FROM settings WHERE key='timezone'");
  if (tz && JSON.parse(tz.value) === 'Asia/Dubai') db.run('UPDATE settings SET value=? WHERE key=?', JSON.stringify('Asia/Colombo'), 'timezone');
  const demo = ['noor-al-layl', 'rose-de-sable', 'velvet-vetiver', 'oud-saffron-intense', 'bakhoor-gold', 'coffret-decouverte', 'citrus-medina', 'ambre-royale', 'jasmin-nocturne', 'marine-blanc', 'vanille-souk', 'cuir-andalou', 'the-blanc', 'safran-bleu', 'figue-matin', 'peony-poudre', 'noir-epice', 'eau-de-oasis'];
  for (const id of demo) {
    const p = db.get("SELECT price FROM products WHERE id=? AND currency='AED'", id);
    if (p) db.run('UPDATE products SET price=? WHERE id=?', toLkr(p.price), id);
  }
  db.run("UPDATE products SET currency='LKR' WHERE currency='AED'");
  db.run("INSERT OR REPLACE INTO settings(key,value,updated_at) VALUES('lk_localised','1',?)", Date.now());
}

// Pictures on our own server are kept as a path (/uploads/..., /brand/...), never as a full link:
// a full link stops working the day the shop's address changes.
function ownPath(u) {
  try {
    const x = new URL(u), own = [cfg.STORE_ORIGIN, process.env.RENDER_EXTERNAL_URL].filter(Boolean).map((o) => new URL(o).host);
    return (own.includes(x.host) || own.includes(x.host.replace(/^www\./, ''))) && /^\/(uploads|brand)\//.test(x.pathname) ? x.pathname : u;
  } catch { return u; }
}
function fixPictureLinks() {
  for (const p of db.all("SELECT id, image_url, images FROM products WHERE images LIKE '%http%' OR image_url LIKE 'http%'")) {
    const imgs = p.images ? JSON.stringify(parse(p.images).map(ownPath)) : p.images, first = p.image_url ? ownPath(p.image_url) : p.image_url;
    if (imgs !== p.images || first !== p.image_url) db.run('UPDATE products SET images=?, image_url=? WHERE id=?', imgs, first, p.id);
  }
}
// Our own bottle photos were redrawn on white at one size ("-cut"). Products that still use the older file get the new one.
const CUT = new Set(require('fs').readdirSync(require('path').join(__dirname, '..', '..', 'public', 'brand', 'products')).filter((f) => f.endsWith('-cut.webp')).map((f) => '/brand/products/' + f));
const cutPath = (u) => { const c = String(u).replace(/^(\/brand\/products\/[\w-]+)\.webp$/, '$1-cut.webp'); return CUT.has(c) ? c : u; };
function useCutPhotos() {
  for (const p of db.all("SELECT id, image_url, images FROM products WHERE images LIKE '%/brand/products/%' OR image_url LIKE '/brand/products/%'")) {
    const imgs = p.images ? JSON.stringify(parse(p.images).map(cutPath)) : p.images, first = p.image_url ? cutPath(p.image_url) : p.image_url;
    if (imgs !== p.images || first !== p.image_url) db.run('UPDATE products SET images=?, image_url=? WHERE id=?', imgs, first, p.id);
  }
}
function seedProducts() {
  // demo products are added once per database. If the owner later deletes them all, they must not come back on restart.
  const seeded = () => db.run("INSERT OR REPLACE INTO settings(key,value,updated_at) VALUES('demo_products_seeded','1',?)", Date.now());
  localiseToSriLanka();
  if (db.get("SELECT 1 x FROM settings WHERE key='demo_products_seeded'")) return;
  if (db.get('SELECT 1 x FROM products LIMIT 1')) {
    seeded();
    // rename-only migration for the demo catalogue (store was renamed Maison Oud -> Ceylon Dusk)
    db.run("UPDATE products SET brand='Ceylon Dusk' WHERE brand='Maison Oud' AND id IN ('noor-al-layl','rose-de-sable','velvet-vetiver','oud-saffron-intense','bakhoor-gold','coffret-decouverte')");
    return;
  }
  const P = (id, name, brand, category, gender, family, top, heart, base, price, size, stock, hue, description) => ({ id, name, brand, category, gender, family, top, heart, base, price, size, stock, hue, description });
  const list = [
    P('noor-al-layl', 'Noor al Layl', 'Ceylon Dusk', 'Oud & Attar', 'Unisex', 'Oud', ['Saffron', 'Cardamom'], ['Oud', 'Rose'], ['Amber', 'Sandalwood'], 640, 50, 24, 20, 'A smoky night-blooming oud softened with Taif rose.'),
    P('rose-de-sable', 'Rose de Sable', 'Ceylon Dusk', 'Women', 'Women', 'Floral', ['Bergamot', 'Pink Pepper'], ['Damask Rose', 'Jasmine'], ['Musk', 'Patchouli'], 420, 75, 40, 350, 'Desert rose with a clean musk finish.'),
    P('citrus-medina', 'Citrus Medina', 'Atelier Zahra', 'Unisex', 'Unisex', 'Citrus', ['Lemon', 'Bergamot', 'Mandarin'], ['Neroli', 'Mint'], ['Cedar', 'White Musk'], 290, 100, 60, 95, 'Sparkling citrus for hot days.'),
    P('ambre-royale', 'Ambre Royale', 'Atelier Zahra', 'Niche', 'Unisex', 'Amber', ['Cinnamon', 'Orange'], ['Labdanum', 'Benzoin'], ['Amber', 'Vanilla', 'Tonka Bean'], 780, 50, 12, 28, 'Resinous, warm and enveloping.'),
    P('velvet-vetiver', 'Velvet Vetiver', 'Ceylon Dusk', 'Men', 'Men', 'Woody', ['Grapefruit', 'Black Pepper'], ['Vetiver', 'Cedar'], ['Oakmoss', 'Sandalwood'], 380, 100, 33, 140, 'Dry, elegant vetiver.'),
    P('jasmin-nocturne', 'Jasmin Nocturne', 'Lumière', 'Women', 'Women', 'Floral', ['Pear', 'Peach'], ['Jasmine', 'Tuberose'], ['Vanilla', 'Musk'], 460, 50, 18, 310, 'Creamy white florals after dark.'),
    P('marine-blanc', 'Marine Blanc', 'Lumière', 'Men', 'Men', 'Aquatic', ['Sea Salt', 'Lemon'], ['Sage', 'Lavender'], ['Driftwood', 'Ambergris'], 340, 100, 45, 200, 'Cool coastal air.'),
    P('oud-saffron-intense', 'Oud Saffron Intense', 'Ceylon Dusk', 'Oud & Attar', 'Unisex', 'Oud', ['Saffron', 'Nutmeg'], ['Oud', 'Leather'], ['Amber', 'Agarwood'], 1150, 50, 6, 15, 'Concentrated oud with a leather edge.'),
    P('vanille-souk', 'Vanille Souk', 'Atelier Zahra', 'Women', 'Women', 'Gourmand', ['Cardamom', 'Date'], ['Vanilla', 'Coffee'], ['Tonka Bean', 'Caramel'], 395, 75, 28, 40, 'Spiced vanilla and roasted coffee.'),
    P('cuir-andalou', 'Cuir Andalou', 'Lumière', 'Niche', 'Unisex', 'Leather', ['Bergamot', 'Pink Pepper'], ['Leather', 'Iris'], ['Suede', 'Patchouli'], 860, 50, 9, 25, 'Soft suede and powdered iris.'),
    P('the-blanc', 'Thé Blanc', 'Lumière', 'Women', 'Women', 'Fresh', ['White Tea', 'Pear'], ['Lily of the Valley', 'Freesia'], ['White Musk', 'Cedar'], 310, 100, 52, 120, 'Light, clean white tea.'),
    P('safran-bleu', 'Safran Bleu', 'Atelier Zahra', 'Men', 'Men', 'Oriental', ['Saffron', 'Bergamot'], ['Geranium', 'Cinnamon'], ['Amber', 'Cedar'], 520, 100, 21, 215, 'Saffron over cool woods.'),
    P('bakhoor-gold', 'Bakhoor Gold', 'Ceylon Dusk', 'Oud & Attar', 'Unisex', 'Oud', ['Incense', 'Rose'], ['Oud', 'Frankincense'], ['Sandalwood', 'Musk'], 690, 50, 0, 35, 'Incense smoke and golden oud. Currently sold out.'),
    P('figue-matin', 'Figue du Matin', 'Lumière', 'Unisex', 'Unisex', 'Fresh', ['Fig Leaf', 'Green Tea'], ['Fig', 'Coconut'], ['Cedar', 'Sandalwood'], 360, 75, 35, 85, 'Green fig and milky woods.'),
    P('coffret-decouverte', 'Discovery Coffret', 'Ceylon Dusk', 'Gift Sets', 'Unisex', 'Mixed', ['Assorted'], ['Assorted'], ['Assorted'], 330, 5, 70, 45, 'Five 10 ml travel sprays to find your signature.'),
    P('peony-poudre', 'Pivoine Poudrée', 'Atelier Zahra', 'Women', 'Women', 'Floral', ['Lychee', 'Raspberry'], ['Peony', 'Rose'], ['Musk', 'Cashmere Wood'], 405, 75, 30, 330, 'Powdery peony with soft musk.'),
    P('noir-epice', 'Noir Épicé', 'Lumière', 'Men', 'Men', 'Oriental', ['Cardamom', 'Black Pepper'], ['Cinnamon', 'Incense'], ['Vanilla', 'Patchouli', 'Amber'], 480, 100, 26, 10, 'Dark spice and smoky amber.'),
    P('eau-de-oasis', 'Eau d’Oasis', 'Atelier Zahra', 'Unisex', 'Unisex', 'Aquatic', ['Mint', 'Lime'], ['Water Lily', 'Jasmine'], ['White Musk', 'Moss'], 300, 100, 48, 175, 'Cool, watery green.'),
  ];
  db.tx(() => {
    for (const p of list) db.run('INSERT INTO products(id,sku,name,brand,category,gender,family,top_notes,heart_notes,base_notes,price,currency,size_ml,stock,hue,description,active,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      p.id, 'SKU-' + p.id.toUpperCase().slice(0, 10), p.name, p.brand, p.category, p.gender, p.family, JSON.stringify(p.top), JSON.stringify(p.heart), JSON.stringify(p.base), toLkr(p.price), S.get('currency'), p.size, p.stock, p.hue, p.description, 1, Date.now());
  });
  seeded();
}

// One-time price changes the owner asked for. Each runs once, and only while the old price still stands, so an edit in the admin wins.
const NEW_PRICES = [{ id: '9-pm', from: 19000, to: 13100 }, { id: 'khamrah', from: 15000, to: 13000 }];
function repriceOnce(list = NEW_PRICES) {
  for (const x of list) db.tx(() => { if (db.run("INSERT OR IGNORE INTO settings(key,value,updated_at) VALUES(?,'1',?)", `repriced:${x.id}:${x.to}`, Date.now()).changes) db.run('UPDATE products SET price=? WHERE id=? AND price=?', x.to, x.id, x.from); });
}

// Products listed in content/products.json are added once each. After that the admin owns them: edits stay, and a deleted one does not come back.
function addListed(list = require('../content/products.json')) {
  for (const p of list) db.tx(() => {
    if (!db.run("INSERT OR IGNORE INTO settings(key,value,updated_at) VALUES(?,'1',?)", 'listed_product:' + p.id, Date.now()).changes || db.get('SELECT 1 x FROM products WHERE id=?', p.id)) return;
    db.run('INSERT INTO products(id,sku,name,brand,category,gender,family,top_notes,heart_notes,base_notes,price,currency,size_ml,stock,hue,description,active,created_at,image_url,images,preorder) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,?,?)',
      p.id, p.sku, p.name, p.brand, p.category, p.gender, p.family, JSON.stringify(p.top), JSON.stringify(p.heart), JSON.stringify(p.base), p.price, S.get('currency'), p.size_ml, p.stock, p.hue, p.description, Date.now(), p.images[0], JSON.stringify(p.images), p.preorder ? 1 : 0);
  });
}

function bottleSvg(p) {
  const h = p?.hue ?? 30;
  const x = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const wrap = (t, n) => { const w = String(t || '').toUpperCase().split(/\s+/), L = []; let c = ''; for (const a of w) { if ((c + ' ' + a).trim().length > n && c) { L.push(c); c = a; } else c = (c + ' ' + a).trim(); } if (c) L.push(c); return L.slice(0, 3); };
  const lines = wrap(p?.name, 12), y0 = 232 - (lines.length - 1) * 7;
  const label = lines.map((l, i) => `<text x="150" y="${y0 + i * 14}" text-anchor="middle" font-family="Inter Tight,Helvetica,Arial,sans-serif" font-size="10.5" letter-spacing="1.2" fill="#222">${x(l)}</text>`).join('');
  // minimal studio shot: grey backdrop, black domed cap, clear glass, soft tint from the product hue, drop shadow to the right
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 375"><defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#EFE6D8"/><stop offset="1" stop-color="#DCCDB7"/></linearGradient><linearGradient id="gl" x1="0" x2="1"><stop offset="0" stop-color="hsl(${h},35%,92%)" stop-opacity=".95"/><stop offset=".55" stop-color="hsl(${h},45%,84%)" stop-opacity=".9"/><stop offset="1" stop-color="hsl(${h},50%,70%)" stop-opacity=".95"/></linearGradient><radialGradient id="cap" cx=".35" cy=".3" r=".8"><stop offset="0" stop-color="#6d665c"/><stop offset="1" stop-color="#23211C"/></radialGradient><filter id="bl"><feGaussianBlur stdDeviation="7"/></filter></defs><rect width="300" height="375" fill="url(#bg)"/><ellipse cx="176" cy="318" rx="74" ry="11" fill="#000" opacity=".22" filter="url(#bl)"/><rect x="92" y="150" width="116" height="164" rx="5" fill="url(#gl)" stroke="#fff" stroke-opacity=".75"/><rect x="100" y="260" width="100" height="46" fill="hsl(${h},55%,60%)" opacity=".28"/><rect x="112" y="190" width="76" height="66" fill="#fff" fill-opacity=".92"/><text x="150" y="206" text-anchor="middle" font-family="Inter Tight,Helvetica,Arial,sans-serif" font-size="6.5" letter-spacing="1.6" fill="#555">${x(String(p?.brand || 'MAISON OUD').toUpperCase())}</text>${label}<rect x="136" y="138" width="28" height="14" fill="#cfd9dc"/><rect x="136" y="144" width="28" height="4" fill="#5F452B"/><path d="M122 138v-24a28 28 0 0 1 56 0v24z" fill="url(#cap)"/></svg>`;
}

module.exports = { DISTRICTS, DELIVERY_DAYS, RETURN_DAYS, FREE_DELIVERY_OVER, DELIVERY_FEE, addListed, repriceOnce, PREORDER, ownPath, fixPictureLinks, useCutPhotos, cutPath, galleryOf, BASKET, ensureBasket, newBasket, product, cartView, touchCart, recommend, seedProducts, bottleSvg, parse };
