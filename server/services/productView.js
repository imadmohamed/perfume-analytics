'use strict';
// The perfume page itself, drawn on the server and sent complete: photo, price, button and notes are there in the first paint.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const money = (n, cur) => `${cur} ${Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
// Which picture belongs to which perfume note. The pictures are our own drawings in /brand/notes. The first match wins; a note nobody knows gets a drop.
const NOTE_PICS = [
  ['lily-of-the-valley', /lily of the valley|muguet|mahonial/], ['watermelon', /watermelon/], ['dragon-fruit', /dragon ?fruit|pitahaya|pitaya/], ['star-anise', /anise/], ['dates', /\bdates?\b/], ['orange-blossom', /orange (blossom|flower)|neroli|petit ?grain/], ['pink-pepper', /pink ?(pepper|berr)/], ['black-pepper', /pepper(?!mint)/],
  ['blackcurrant', /black ?-?(currant|berr)|cassis/], ['red-berries', /red ?-?(currant|berr|fruit)|cranberr/], ['raspberry', /raspberr/], ['strawberry', /strawberr/], ['juniper', /juniper|blueberr/],
  ['ambergris', /ambergris|ambrox|ambrof|ambergr/], ['amber', /amber|labdanum|benzoin|cistus/], ['incense', /incense|frankincense|olibanum|myrrh|resin|elemi/], ['smoke', /smok|tobacco|birch tar/],
  ['pineapple', /pineapple|tropical/], ['bergamot', /bergamot/], ['lime', /lime\b/], ['lemon', /lemon|citron|yuzu|verbena|citrus/], ['mandarin', /mandarin|tangerine|clementine/], ['grapefruit', /grapefruit|pomelo/], ['orange', /orange/],
  ['pear', /pear/], ['peach', /peach|apricot|osmanthus|nectarine|mango|lychee/], ['plum', /plum|prune/], ['cherry', /cherr|candied/], ['apple', /apple/], ['coconut', /coco ?nut/],
  ['jasmine', /jasmin|gardenia|magnolia|tiare|frangipani|water lily|freesia|white flower|cotton/], ['tuberose', /tuberose/], ['ylang', /ylang|mimosa/], ['violet', /violet|heliotrope/], ['iris', /iris|orris/], ['geranium', /geranium|cyclamen|orchid/], ['lily', /lil(y|ies)|lotus/],
  ['sandalwood', /sandal/], ['cedar', /cedar|cypress|pine\b|fir\b|driftwood|cashmere wood|cashmeran|guaiac|rosewood|papyrus/], ['oud', /\boud\b|agar ?wood|\baoud\b|ebony/], ['birch', /birch/],
  ['rose-red', /damask|taif|red rose/], ['rose', /rose\b|peony|rose\s|carnation/], ['lavender', /lavand|lavender/],
  ['cinnamon', /cinnamon|cassia/], ['cardamom', /cardam/], ['clove', /clove/], ['nutmeg', /nutmeg|mace\b|cumin|spic/], ['ginger', /ginger|turmeric/], ['saffron', /saffron/],
  ['vanilla', /vanill/], ['tonka-bean', /tonka|coumarin/], ['coffee', /coffee/], ['cacao', /cacao|cocoa|chocolate/], ['almond', /almond|hazelnut|pistachio|praline|walnut|chestnut/], ['honey', /honey|rum\b|cognac|whisk/], ['sugar', /sugar|caramel|toffee|marshmallow|gourmand|candy|cream|milk/],
  ['patchouli', /patchouli|akigala/], ['mint', /mint/], ['basil', /basil/], ['sage', /sage|rosemary|thyme|artemisia|eucalyptus|absinth|davana/], ['tea', /\btea\b|mat[eé]\b|bamboo|green note|grass|leaf|leaves/], ['fig', /\bfig\b/],
  ['oakmoss', /moss|lichen/], ['vetiver', /vetiver|hay\b/], ['leather', /leather|suede|castoreum/], ['musk', /musk|powder|cashmere|aldehyd/], ['sea', /sea\b|marine|aqua|water|salt|ocean|ozon|calone|mineral/], ['cedar', /wood/],
];
const notePic = (n) => { const t = String(n).toLowerCase(); return '/brand/notes/' + ((NOTE_PICS.find((x) => x[1].test(t)) || ['other'])[0]) + '.webp'; };
// One row per layer. On a phone the row is wider than the screen on purpose: the cut-off card invites a swipe.
const noteRow = (title, list) => (!list.length ? '' : `<section class="nrow"><h3>${title}</h3><div class="nscroll" tabindex="0" role="list" aria-label="${title}">${list.map((n) => `<div class="nt" role="listitem"><img src="${notePic(n)}" alt="" width="72" height="72" loading="lazy"><span>${esc(n)}</span></div>`).join('')}</div></section>`);
const noteRows = (n) => (n.top.length + n.heart.length + n.base.length ? `<div class="nrows">${noteRow('Top notes', n.top)}${noteRow('Heart notes', n.heart)}${noteRow('Base notes', n.base)}</div>` : '');

function gallery(p) {
  const many = p.images.length > 1;
  return `<div class="pimg gal" ${many ? 'data-slides' : ''} role="group" aria-roledescription="carousel" aria-label="${esc(p.name)} pictures">${p.images.map((u, i) => `<img ${i ? '' : 'fetchpriority="high"'} class="${i ? '' : 'on'}" ${i ? 'data-src' : 'src'}="${esc(u)}" alt="${esc(p.name)}${i ? ' – picture ' + (i + 1) : ''}">`).join('')}
    ${many ? `<button class="gnav prev" aria-label="Previous picture">‹</button><button class="gnav next" aria-label="Next picture">›</button><button class="gpause" aria-label="Pause slideshow">Ⅱ</button><div class="dots">${p.images.map((_, i) => `<i data-i="${i}" class="${i ? '' : 'on'}"></i>`).join('')}</div>` : ''}</div>`;
}
// phones only: always at the bottom of the screen, so nobody has to look for the button
function buyBar(p) {
  if (!p.in_stock) return '';
  const max = p.preorder ? 10 : Math.min(10, p.stock);
  return `<div class="buybar" role="group" aria-label="Buy ${esc(p.name)}"><label><span>Qty</span><select id="bqty" aria-label="Quantity">${Array.from({ length: max }, (_, i) => `<option>${i + 1}</option>`).join('')}</select></label>
   <button type="button" class="now" id="bnow" data-pa-id="bar-buy-now">${p.preorder ? 'Pre-order now' : 'Buy now'}</button><button type="button" class="add" id="badd" data-pa-id="bar-add">Add to bag</button></div>`;
}
function view(p, wait) {
  return `${gallery(p)}
   <div data-pid="${esc(p.id)}"><div class="muted mono" style="text-transform:uppercase;letter-spacing:.12em;font-size:11px;margin-bottom:10px"><a href="/?brand=${encodeURIComponent(p.brand)}" style="text-decoration:none" data-pa-id="brand-link">${esc(p.brand)}</a> · ${esc(p.category)}</div><h1 style="font-size:30px">${esc(p.name)}</h1>
   <p><span class="tag">${esc(p.family)} family</span><span class="tag">${esc(p.size_ml)} ml</span>${p.preorder ? '<span class="tag">Pre-order</span>' : p.in_stock ? (p.low ? `<span class="tag low">Low stock · only ${p.stock} left</span>` : '') : '<span class="tag out">Sold out</span>'}</p>
   <p style="font:400 18px var(--mono);letter-spacing:.06em;margin:14px 0 18px">${money(p.price, p.currency)}</p>
   <p>${esc(p.description)}</p>
   ${p.preorder ? `<div class="panel wait"><b>Delivery takes ${esc(wait)}</b><br>We get this perfume for you after you pay. Card payment only, no cash on delivery.</div>` : ''}
   ${p.preorder && !p.in_stock ? '<div class="panel"><b>Pre-orders open soon</b><p class="muted sans" style="margin:6px 0 0">We are getting card payment ready. Please check back in a few days.</p></div>' : p.in_stock ? `<div style="display:flex;gap:10px"><button class="btn gold mainadd" data-act="add" data-pa-id="add-main" style="flex:1">${p.preorder ? 'Pre-order now' : 'Add to bag'}</button><button class="btn alt" data-act="wish" data-pa-id="wish-main">♡ Wishlist</button></div>`
     : `<div class="panel"><b>Notify me when it is back</b><p class="muted sans" style="font-size:13px;margin:6px 0">We will send one email when it returns. No other marketing is sent from this request.</p><div style="display:flex;gap:8px"><input class="t" id="nem" type="email" placeholder="you@example.com" autocomplete="email" data-pa-mask><button class="btn" id="nbtn">Notify me</button></div><div id="nmsg"></div></div>`}
   ${noteRows(p.notes)}
   </div>${buyBar(p)}`;
}
module.exports = { view, notePic, NOTE_PICS };
