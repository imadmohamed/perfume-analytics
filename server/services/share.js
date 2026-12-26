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
const blog = require('./blog');
const productView = require('./productView');
const S = require('./settings');

const PUB = path.join(__dirname, '..', '..', 'public');
const SHOP_CARD = path.join(PUB, 'brand', 'link-card-dusk.jpg'); // a new file name makes the apps fetch the new picture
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
  return localFile(u) ? `${origin()}/share/card/${encodeURIComponent(p.id)}.jpg?v=${versionOf(u + CARD)}` : `${origin()}/share/_shop.jpg?v=${versionOf('link-card-dusk')}`;
}
// The picture chat apps show for a product link: square, with our small logo in the bottom left corner. Mails and search engines keep the plain photo.
const CARD = 'dusk-1'; // change this when the design changes, so apps fetch the new picture
async function cardJpeg(id) { // -> path of the JPEG
  const p = find(id); const src = p && localFile(p.image);
  if (!src) return jpeg('_shop');
  const out = path.join(DIR, versionOf(src + fs.statSync(src).mtimeMs + CARD) + '.jpg');
  if (!fs.existsSync(out)) {
    fs.mkdirSync(DIR, { recursive: true });
    const sharp = require('sharp'), S = 1000, tmp = `${out}.${process.pid}.${Date.now()}.tmp`;
    const { data, info } = await sharp(src, { limitInputPixels: 60e6 }).rotate().resize(S, S, { fit: 'inside' }).flatten({ background: '#ffffff' }).png().toBuffer({ resolveWithObject: true });
    const w = S - info.width, h = S - info.height; // the photo's own background carries on to the edges
    const logo = await sharp(path.join(PUB, 'brand', 'mark-dusk.svg'), { density: 300 }).resize({ height: 112 }).png().toBuffer({ resolveWithObject: true });
    const square = await sharp(data).extend({ left: w >> 1, right: w - (w >> 1), top: h >> 1, bottom: h - (h >> 1), extendWith: 'copy' }).png().toBuffer();
    await sharp(square).composite([{ input: { create: { width: S, height: S, channels: 3, background: '#F5EFE6' } }, blend: 'multiply' }, { input: logo.data, left: 44, top: S - 44 - logo.info.height }]).jpeg({ quality: 80, mozjpeg: true }).toFile(tmp);
    fs.renameSync(tmp, out);
  }
  return out;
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
const abs = (u) => (/^https:/.test(u) ? u : origin() + u);
const ld = (o) => `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', ...o }).replace(/</g, '\\u003c')}</script>`;
const crumbs = (...list) => ld({ '@type': 'BreadcrumbList', itemListElement: list.map(([name, u], i) => ({ '@type': 'ListItem', position: i + 1, name, item: origin() + u })) });
const LOGO = () => origin() + '/brand/app-icon-dusk.png';
// tab: the title search engines show (title is what chat apps show in a preview). fill: text placed in the page before any script runs.
function withTags(html, { title, tab, desc, image, url, type, price, currency, extra = '', fill = {} }) {
  const m = (k, v, a = 'property') => (v === undefined ? '' : `<meta ${a}="${k}" content="${esc(v)}">`);
  const tags = m('description', desc, 'name') + `<link rel="canonical" href="${esc(url)}">` + m('google-site-verification', process.env.GOOGLE_SITE_VERIFICATION || undefined, 'name') + m('og:site_name', 'Ceylon Dusk') + m('og:type', type) + m('og:title', title) + m('og:description', desc) + m('og:url', url) + m('og:image', image) + m('og:image:alt', title)
    + m('product:price:amount', price) + m('product:price:currency', currency) + m('twitter:card', 'summary_large_image', 'name') + m('twitter:title', title, 'name') + m('twitter:description', desc, 'name') + m('twitter:image', image, 'name') + extra;
  html = html.replace(/<title>[^<]*<\/title>/, () => `<title>${esc(tab || title + ' · Ceylon Dusk')}</title>${tags}`);
  for (const [k, v] of Object.entries(fill)) html = html.replace(`<!--${k}-->`, () => v);
  return html;
}
const coverOf = (p) => (p.cover.startsWith('/brand/blog/') ? p.cover + '?v=dusk' : p.cover); // redrawn covers: a new address, so phones do not show the old ones
const postCard = (p) => `<a class="post" href="/blog/${esc(p.slug)}">${p.cover ? `<img src="${esc(coverOf(p))}" alt="" loading="lazy" width="1200" height="630">` : ''}<b>${esc(p.title)}</b><span>${esc(p.description)}</span></a>`;
// one article at a time; only the first picture is in the page, the others are fetched just before their turn (store.js bindBlog)
const postRow = (list, head) => (list.length ? `<section class="posts-sec"><h2>${head}</h2><div class="bslide" role="group" aria-roledescription="carousel" aria-label="${head}">${list.map((p, i) => (i ? postCard(p).replace(' src="', ' data-src="') : postCard(p).replace('class="post"', 'class="post on"'))).join('')}</div>${list.length > 1 ? `<div class="bnav">${list.map((p, i) => `<button type="button" class="bdot${i ? '' : ' on'}" data-i="${i}" aria-label="Article ${i + 1} of ${list.length}"></button>`).join('')}</div>` : ''}</section>` : '');
const money = (p) => `${p.currency} ${Number(p.price).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
const fullName = (p) => (p.name.toLowerCase().includes(String(p.brand).toLowerCase()) ? p.name : `${p.brand} ${p.name}`);
const exists = (id) => !!find(id);
// The same card store.js draws. Sending it ready-made means nothing on the page moves while scripts load, so a tap always lands on what the buyer sees.
function card(p, i0 = 0) {
  const id = esc(p.id), many = p.images.length > 1;
  return `<article class="card" data-pid="${id}"><div class="ph-wrap"><a class="stretch" href="/product/${id}" data-pa-id="card-${id}"><div class="ph ${many ? 'multi' : ''}" ${many ? 'data-slides' : ''}>${p.images.map((u, i) => `<img class="${i ? '' : 'on'}" ${i ? 'data-src' : 'src'}="${esc(u)}" alt="${esc(fullName(p))} ${esc(p.size_ml)} ml${i ? ' – picture ' + (i + 1) : ''}"${!i && i0 > 3 ? ' loading="lazy"' : ''}>`).join('')}</div></a>${p.preorder ? '<span class="soldout">Pre-order</span>' : p.low ? `<span class="soldout">Only ${p.stock} left</span>` : p.in_stock ? '' : '<span class="soldout">Sold out</span>'}<button class="heart" data-act="wish" data-pa-id="wish-${id}" aria-label="Wishlist" aria-pressed="false">♡</button>${p.in_stock ? `<button class="quick" data-act="add" data-pa-id="add-${id}">${p.preorder ? 'Pre-order' : 'Add to bag'}</button>` : `<a class="quick" href="/product/${id}">${p.preorder ? 'Opens soon' : 'Notify me'}</a>`}</div><div class="cap"><a href="/product/${id}">${esc(p.name)}</a><span class="price">${esc(money(p))}</span></div><div class="sub"><span class="vh">${esc(p.brand)} · </span>${esc(p.family)} · ${esc(p.size_ml)} ml</div></article>`;
}
const byName = (a, b) => a.name.localeCompare(b.name);
const TILE = '<div class="introtile" role="note" aria-label="Where Arabian scents meet Sri Lankan cinnamon."><span class="glow" aria-hidden="true">Where Arabian scents meet Sri Lankan cinnamon.</span></div>';

// ---------- brand pages and men / women / unisex pages: made from the perfumes on sale, so prices and names are always right ----------
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
function LISTS() {
  const all = db.all('SELECT * FROM products WHERE active=1').map(commerce.product).sort(byName), by = (k) => [...new Set(all.map((p) => p[k]).filter(Boolean))].sort();
  return [...by('brand').map((b) => ({ kind: 'brand', key: b, path: '/brands/' + slug(b), name: b, title: `${b} perfumes in Sri Lanka`, items: all.filter((p) => p.brand === b) })),
    ...['Men', 'Women', 'Unisex'].map((g) => ({ kind: 'for', key: g, path: '/perfumes/' + slug(g), name: g === 'Unisex' ? 'Unisex perfumes' : `Perfumes for ${g.toLowerCase()}`, title: g === 'Unisex' ? 'Unisex perfumes in Sri Lanka' : `Perfumes for ${g.toLowerCase()} in Sri Lanka`, items: all.filter((p) => p.gender === g) }))]
    .filter((l) => l.items.length > 1); // one perfume alone is no list: its own page says it all
}
const brandList = (b) => LISTS().find((l) => l.kind === 'brand' && l.key === b);
// the brand and kind pages that fit an article: those of its perfumes, or all of them when it is about no perfume in particular
function listsFor(ids) {
  const ps = ids.map(find).filter(Boolean), all = LISTS(), fit = all.filter((l) => ps.some((p) => (l.kind === 'brand' ? p.brand : p.gender) === l.key));
  return fit.length ? fit : all;
}
const listLinks = (lists) => `<nav class="lists" aria-label="Shop by brand and kind">${lists.map((l) => `<a href="${l.path}">${esc(l.name)}</a>`).join('')}</nav>`;
function listPage(path) {
  const all = LISTS(), l = all.find((x) => x.path === path); if (!l) return null;
  const lo = l.items.reduce((a, b) => (b.price < a.price ? b : a)), hi = l.items.reduce((a, b) => (b.price > a.price ? b : a)), stock = l.items.some((p) => p.in_stock && !p.preorder);
  const what = l.kind === 'brand' ? `${l.items.length} ${l.name} perfumes` : `${l.items.length} ${l.name.toLowerCase()}`;
  const lead = `Ceylon Dusk has ${what}${lo.price === hi.price ? ` at ${money(lo)}` : `, from ${money(lo)} to ${money(hi)}`}. We deliver across Sri Lanka for ${lo.currency} ${commerce.DELIVERY_FEE.toLocaleString('en-US')}, free from ${lo.currency} ${commerce.FREE_DELIVERY_OVER.toLocaleString('en-US')}.${stock ? ` Perfumes in stock reach you within ${commerce.DELIVERY_DAYS} working days, and you can pay in cash on delivery.` : ''}`;
  const state = (p) => (p.preorder ? 'Pre-order' : p.in_stock ? 'In stock' : 'Sold out');
  const main = `<main><p class="crumb"><a href="/">Shop</a> / ${esc(l.name)}</p><h1>${esc(l.title)}</h1><p class="lead">${esc(lead)}</p>
<div class="grid" id="grid">${l.items.map(card).join('')}</div>
<section class="article plist"><div class="body"><h2>${esc(l.name)} price list</h2><div class="tw"><table><thead><tr><th>Perfume</th><th>Scent</th><th>Price</th><th>Now</th></tr></thead><tbody>${l.items.map((p) => `<tr><td><a href="/product/${encodeURIComponent(p.id)}">${esc(l.kind === 'brand' ? p.name : fullName(p))}</a>, ${esc(p.size_ml)} ml</td><td>${esc(p.family)}</td><td>${esc(money(p))}</td><td>${state(p)}</td></tr>`).join('')}</tbody></table></div></div></section>
<section class="posts-sec"><h2>More perfumes</h2>${listLinks(all.filter((x) => x.path !== path))}</section></main>`;
  const js = "layout();(async()=>{bindCards(document.body);await loadWishlist();markWished()})();";
  return withTags(shell(main).replace('layout();', () => js), { title: l.title, tab: `${l.title}: prices · Ceylon Dusk`, desc: lead, type: 'website', url: origin() + path, image: imageFor(l.items[0]),
    extra: crumbs(['Shop', '/'], [l.name, path]) + itemList(l.title, l.items) });
}
const itemList = (name, items) => ld({ '@type': 'ItemList', name, numberOfItems: items.length, itemListElement: items.map((p, i) => ({ '@type': 'ListItem', position: i + 1, name: fullName(p), url: `${origin()}/product/${encodeURIComponent(p.id)}` })) });

function productPage(id) {
  const p = find(id); if (!p) return page('product.html').replace('<!--VIEW-->', '<p>Product not found. <a href="/">Back to shop</a></p>');
  const price = money(p), about = String(p.description || '').replace(/\s+/g, ' ').trim(), url = `${origin()}/product/${encodeURIComponent(p.id)}`, rv = require('./reviews').forProduct(p.id);
  const photos = p.images.filter((u) => !u.startsWith('/img/')).map(abs);
  const data = ld({ '@type': 'Product', name: `${fullName(p)} ${p.size_ml} ml`, description: about || undefined, image: photos.length ? photos : undefined, sku: p.sku || undefined, brand: { '@type': 'Brand', name: p.brand }, category: 'Perfume', size: `${p.size_ml} ml`, audience: { '@type': 'PeopleAudience', suggestedGender: { Men: 'male', Women: 'female' }[p.gender] || 'unisex' },
    additionalProperty: [['Fragrance family', p.family], ['Top notes', p.notes.top.join(', ')], ['Heart notes', p.notes.heart.join(', ')], ['Base notes', p.notes.base.join(', ')]].filter((x) => x[1]).map(([name, value]) => ({ '@type': 'PropertyValue', name, value })),
    offers: { '@type': 'Offer', url, price: p.price, priceCurrency: p.currency, itemCondition: 'https://schema.org/NewCondition', shippingDetails: { '@type': 'OfferShippingDetails', shippingRate: { '@type': 'MonetaryAmount', value: p.price >= commerce.FREE_DELIVERY_OVER ? 0 : commerce.DELIVERY_FEE, currency: p.currency }, shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'LK' }, ...(p.preorder ? {} : { deliveryTime: { '@type': 'ShippingDeliveryTime', handlingTime: { '@type': 'QuantitativeValue', minValue: 0, maxValue: 1, unitCode: 'DAY' }, transitTime: { '@type': 'QuantitativeValue', minValue: 1, maxValue: commerce.DELIVERY_DAYS - 1, unitCode: 'DAY' } } }) },
      hasMerchantReturnPolicy: { '@type': 'MerchantReturnPolicy', applicableCountry: 'LK', returnPolicyCategory: 'https://schema.org/MerchantReturnFiniteReturnWindow', merchantReturnDays: commerce.RETURN_DAYS, returnMethod: 'https://schema.org/ReturnByMail', returnFees: 'https://schema.org/ReturnFeesCustomerResponsibility', merchantReturnLink: origin() + '/return-policy' }, availability: 'https://schema.org/' + (!p.in_stock ? 'OutOfStock' : p.preorder ? 'PreOrder' : 'InStock'), seller: { '@type': 'Organization', name: 'Ceylon Dusk' } },
    ...(rv.count ? { aggregateRating: { '@type': 'AggregateRating', ratingValue: rv.average, reviewCount: rv.count }, review: rv.list.slice(0, 5).map((r) => ({ '@type': 'Review', author: { '@type': 'Person', name: r.name }, datePublished: new Date(r.date).toISOString().slice(0, 10), reviewRating: { '@type': 'Rating', ratingValue: r.rating }, reviewBody: r.text || undefined })) } : {}) });
  return withTags(page('product.html'), { title: p.name.toLowerCase().includes(String(p.brand).toLowerCase()) ? p.name : `${p.name} by ${p.brand}`, tab: `${fullName(p)} ${p.size_ml} ml price in Sri Lanka · Ceylon Dusk`, type: 'product', price: p.price, currency: p.currency, image: imageFor(p), url,
    desc: [price, `${p.size_ml} ml`, p.preorder ? `Pre-order, ${commerce.PREORDER.text}` : p.in_stock ? '' : 'Sold out'].filter(Boolean).join(' · ') + (about ? `. ${about.length > 140 ? about.slice(0, 139).trimEnd() + '…' : about}` : ''),
    extra: data + crumbs(['Shop', '/'], ...(brandList(p.brand) ? [[p.brand, brandList(p.brand).path]] : []), [p.name, `/product/${encodeURIComponent(p.id)}`]),
    fill: { VIEW: productView.view(p, commerce.PREORDER.text, { fee: commerce.DELIVERY_FEE, over: commerce.FREE_DELIVERY_OVER, days: commerce.DELIVERY_DAYS, ret: commerce.RETURN_DAYS, full: fullName(p), more: [brandList(p.brand), LISTS().find((l) => l.kind === 'for' && l.key === p.gender)].filter(Boolean) }), POSTS: postRow(blog.forProduct(p.id), 'Read before you buy') } });
}
function homePage() {
  const list = db.all('SELECT * FROM products WHERE active=1').map(commerce.product).sort(byName), cards = list.map(card), desc = 'Arabian perfumes delivered across Sri Lanka by Ceylon Dusk. Cash on delivery. Where Arabian scents meet Sri Lankan cinnamon.';
  cards.splice(2, 0, TILE);
  return withTags(page('index.html'), { title: 'Perfumes', tab: 'Arabian Perfumes in Sri Lanka · Ceylon Dusk', type: 'website', url: origin() + '/', image: `${origin()}/share/_shop.jpg?v=${versionOf('link-card-dusk')}`, desc,
    extra: ld({ '@type': 'OnlineStore', name: 'Ceylon Dusk', url: origin() + '/', logo: LOGO(), slogan: 'Where Arabian scents meet Sri Lankan cinnamon', areaServed: 'LK', ...(cfg.SMTP_USER ? { email: cfg.SMTP_USER } : {}) }) + ld({ '@type': 'WebSite', name: 'Ceylon Dusk', url: origin() + '/' }) + itemList('Arabian perfumes in Sri Lanka', list),
    fill: { H1: '<h1 class="vh">Arabian perfumes in Sri Lanka</h1>', GRID: cards.join(''), POSTS: (LISTS().length ? `<section class="posts-sec"><h2>Shop by brand and kind</h2>${listLinks(LISTS())}</section>` : '') + postRow(blog.live(3), 'From our blog') } });
}
// ---------- pre-order ----------
function preorderPage() {
  const list = db.all('SELECT * FROM products WHERE active=1 AND preorder=1').map(commerce.product).sort(byName), open = require('./payhere').enabled(), t = commerce.PREORDER.text;
  const main = `<main><h1>Pre-order</h1><p class="lead">Perfumes we do not keep in stock. You pay by card, we get the bottle for you, and it reaches you in ${t}.</p>
${open || !list.length ? '' : '<p class="panel wait"><b>Pre-orders open soon.</b> We are getting card payment ready.</p>'}
<div class="grid" id="grid">${list.map(card).join('')}</div>${list.length ? '' : '<p class="panel">The first pre-order perfumes are coming soon. <a href="/">See what is in stock now</a></p>'}</main>`;
  const js = "layout();(async()=>{bindCards(document.body);await loadWishlist();markWished()})();";
  return withTags(shell(main).replace('layout();', () => js), { title: 'Pre-order perfumes', tab: 'Pre-order Perfumes in Sri Lanka · Ceylon Dusk', type: 'website', url: origin() + '/preorder', image: `${origin()}/share/_shop.jpg?v=${versionOf('link-card-dusk')}`,
    desc: `Pre-order Arabian perfumes in Sri Lanka. Pay by card and get your bottle delivered in ${t}.`, extra: list.length ? crumbs(['Shop', '/'], ['Pre-order', '/preorder']) : '<meta name="robots" content="noindex">' });
}
// ---------- blog ----------
const shell = (main) => page('order.html').replace(/<title>[\s\S]*?<\/title>/, '<title></title>').replace(/<meta name="pa-path"[^>]*>/, '').replace(/<body>[\s\S]*/, () => `<body>${main}\n<script src="/store.js"></script><script>layout();</script><script src="/tracker.js" defer></script></body></html>`);
const day = (ms) => new Date(ms).toISOString();
function blogPage(missing) {
  const list = blog.live();
  return withTags(shell(`<main><h1>${missing ? 'This article is not here' : 'Perfume guides'}</h1><p class="lead">${missing ? 'It may have moved. Here is what you can read.' : 'Plain answers about choosing, wearing and keeping perfume in Sri Lanka.'}</p>${list.length ? `<div class="posts">${list.map(postCard).join('')}</div>` : '<p class="muted">Our first article is coming soon.</p>'}</main>`),
    { title: 'Perfume guides', tab: 'Perfume guides for Sri Lanka · Ceylon Dusk', desc: 'Plain answers about choosing, wearing and keeping perfume in Sri Lanka: strength, lasting longer in the heat, checking originals and more.', type: 'website', url: origin() + '/blog', image: `${origin()}/share/_shop.jpg?v=${versionOf('link-card-dusk')}`, extra: missing || !list.length ? '<meta name="robots" content="noindex">' : crumbs(['Shop', '/'], ['Blog', '/blog']) });
}
function postPage(slug, preview) {
  const p = preview || blog.find(slug); if (!p) return null;
  const url = `${origin()}/blog/${p.slug}`, at = p.publish_at || Date.now(), image = p.cover ? abs(coverOf(p)) : `${origin()}/share/_shop.jpg?v=${versionOf('link-card-dusk')}`;
  const buy = blog.products(p).map(find).filter(Boolean).map((x) => `<a class="shopit" href="/product/${encodeURIComponent(x.id)}"><img src="${esc(x.image)}" alt="${esc(fullName(x))}" loading="lazy"><span><b>${esc(fullName(x))}</b>${esc(x.size_ml)} ml · ${esc(money(x))}<i>${x.in_stock ? 'See it in the shop' : 'Sold out for now'}</i></span></a>`).join('');
  const lists = listsFor(blog.products(p));
  const date = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: S.get('timezone') }).format(new Date(at));
  return withTags(shell(`<main><article class="article"><p class="crumb"><a href="/">Shop</a> / <a href="/blog">Blog</a></p><h1>${esc(p.title)}</h1><p class="by"><time datetime="${day(at)}">${date}</time> · ${blog.minutes(p)} min read</p>${p.cover ? `<img class="cover" src="${esc(coverOf(p))}" alt="" width="1200" height="630">` : ''}<div class="body">${blog.render(p.body)}</div>${buy ? `<div class="buy">${buy}</div>` : ''}</article>${lists.length ? `<section class="posts-sec"><h2>See the perfumes</h2>${listLinks(lists)}</section>` : ''}${postRow(blog.live(3, p.id), 'Read next')}</main>`),
    { title: p.title, desc: p.description, type: 'article', url, image, extra: ld({ '@type': 'BlogPosting', headline: p.title, description: p.description, image, datePublished: day(at), dateModified: day(Math.max(at, p.updated_at || at)), mainEntityOfPage: url, author: { '@type': 'Organization', name: 'Ceylon Dusk', url: origin() + '/' }, publisher: { '@type': 'Organization', name: 'Ceylon Dusk', logo: { '@type': 'ImageObject', url: LOGO() } } }) + crumbs(['Shop', '/'], ['Blog', '/blog'], [p.title, '/blog/' + p.slug]) });
}
// "Which perfume for hot weather?" names only perfumes of the fresh family that are in stock today, with today's price
function freshNow() {
  const l = db.all("SELECT * FROM products WHERE active=1 AND family='Fresh'").map(commerce.product).filter((p) => p.in_stock && !p.preorder).sort((a, b) => a.price - b.price).slice(0, 5);
  return l.length ? `Our fresh perfumes in stock now: ${l.map((p) => `[${fullName(p)}](/product/${encodeURIComponent(p.id)}) (${p.size_ml} ml, ${money(p)})`).join(', ')}.` : 'Our fresh perfumes are sold out now.';
}
// ---------- information pages (server/content/pages) ----------
const INFO = Object.fromEntries(fs.readdirSync(path.join(__dirname, '../content/pages')).filter((f) => f.endsWith('.md')).map((f) => {
  const [head, ...body] = fs.readFileSync(path.join(__dirname, '../content/pages', f), 'utf8').split('\n---\n'), get = (k) => (head.match(new RegExp(`^${k}: (.*)$`, 'm')) || [])[1] || '';
  return [f.slice(0, -3), { title: get('title'), desc: get('description'), body: body.join('\n---\n') }];
}));
function infoPage(slug) { // prices and times come from the shop itself, so these pages cannot say something else than the bag
  const p = INFO[slug]; if (!p) return null;
  const t = S.get('retention'), v = { fee: commerce.DELIVERY_FEE.toLocaleString('en-US'), over: commerce.FREE_DELIVERY_OVER.toLocaleString('en-US'), wait: commerce.PREORDER.text, days: commerce.DELIVERY_DAYS, ret: commerce.RETURN_DAYS, fresh: slug === 'faq' ? freshNow() : '', stat: t.events_days, rec: t.recordings_days, msg: t.outbox_days, cust: t.inactive_customer_months };
  const fill = (s) => s.replace(/\{(\w+)\}/g, (m, k) => v[k] ?? m), body = blog.render(fill(p.body)).replace(/\borders@ceylondusk\.lk\b/g, '<a href="mailto:$&">$&</a>');
  return withTags(shell(`<main><article class="article"><h1>${esc(p.title)}</h1><div class="body">${body}</div></article></main>`), { title: p.title, tab: `${p.title} · Ceylon Dusk`, desc: fill(p.desc), type: 'website', url: `${origin()}/${slug}`, image: `${origin()}/share/_shop.jpg?v=${versionOf('link-card-dusk')}`, extra: crumbs(['Shop', '/'], [p.title, '/' + slug]) + (slug === 'faq' ? faqData(body) : '') });
}
// the same questions and answers a person reads on the page, in the form search engines read
function faqData(body) {
  const list = body.split(/<h2[^>]*>/).slice(1).map((x) => x.split('</h2>')).map(([q, a]) => ({ '@type': 'Question', name: q.replace(/<[^>]+>/g, '').trim(), acceptedAnswer: { '@type': 'Answer', text: String(a || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').replace(/ ([.,])/g, '$1').trim() } }));
  return list.length ? ld({ '@type': 'FAQPage', mainEntity: list }).replace(/&amp;/g, '&').replace(/&#39;/g, "'") : '';
}
// One rule for everybody, written out by name for the search and AI bots as well, so it is clear that they are welcome here.
const BOTS = ['*', 'Googlebot', 'Google-Extended', 'Bingbot', 'OAI-SearchBot', 'ChatGPT-User', 'GPTBot', 'Claude-SearchBot', 'Claude-User', 'ClaudeBot', 'PerplexityBot', 'Applebot'];
const robots = () => `${BOTS.map((b) => 'User-agent: ' + b).join('\n')}\n${['/checkout', '/cart', '/account', '/order/', '/wishlist', '/feedback'].map((x) => 'Disallow: ' + x).join('\n')}\n\nSitemap: ${origin()}/sitemap.xml\n`;
function sitemap() {
  const u = (loc, mod, pics = []) => `<url><loc>${esc(origin() + loc)}</loc>${mod ? `<lastmod>${day(mod)}</lastmod>` : ''}${pics.map((i) => `<image:image><image:loc>${esc(abs(i))}</image:loc></image:image>`).join('')}</url>`;
  const posts = blog.live(5000);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">${u('/')}${db.get('SELECT 1 x FROM products WHERE active=1 AND preorder=1') ? u('/preorder') : ''}${db.all('SELECT * FROM products WHERE active=1').map(commerce.product).map((p) => u('/product/' + encodeURIComponent(p.id), 0, p.images.filter((x) => !x.startsWith('/img/')))).join('')}${LISTS().map((l) => u(l.path)).join('')}${Object.keys(INFO).map((k) => u('/' + k)).join('')}${posts.length ? u('/blog', posts[0].publish_at) : ''}${posts.map((p) => u('/blog/' + p.slug, Math.max(p.publish_at, p.updated_at || 0), p.cover ? [p.cover] : [])).join('')}</urlset>`;
}
module.exports = { listPage, LISTS, INFO, infoPage, preorderPage, exists, productPage, homePage, jpeg, cardJpeg, blogPage, postPage, robots, sitemap };
