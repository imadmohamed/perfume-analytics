'use strict';
// Which picture belongs to which perfume note. The pictures are our own drawings in /brand/notes. The first match wins; a note nobody knows gets a drop.
const NOTE_PICS = [
  ['lily-of-the-valley', /lily of the valley|muguet/], ['orange-blossom', /orange (blossom|flower)|neroli|petit ?grain/], ['pink-pepper', /pink ?(pepper|berr)/], ['black-pepper', /pepper/],
  ['blackcurrant', /black ?-?(currant|berr)|cassis/], ['red-berries', /red ?-?(currant|berr|fruit)|cranberr/], ['raspberry', /raspberr/], ['strawberry', /strawberr/], ['juniper', /juniper|blueberr/],
  ['ambergris', /ambergris|ambrox|ambergr/], ['amber', /amber|labdanum|benzoin|cistus/], ['incense', /incense|frankincense|olibanum|myrrh|resin|elemi/], ['smoke', /smok|tobacco|birch tar/],
  ['pineapple', /pineapple/], ['bergamot', /bergamot/], ['lime', /lime\b/], ['lemon', /lemon|citron|yuzu|verbena|citrus/], ['mandarin', /mandarin|tangerine|clementine/], ['grapefruit', /grapefruit|pomelo/], ['orange', /orange/],
  ['pear', /pear/], ['peach', /peach|apricot|osmanthus|nectarine|mango|lychee/], ['plum', /plum|prune|\bdate\b/], ['cherry', /cherr/], ['apple', /apple/], ['coconut', /coco ?nut/],
  ['jasmine', /jasmin|gardenia|magnolia|tiare|frangipani|water lily|freesia|white flower|cotton/], ['tuberose', /tuberose/], ['ylang', /ylang|mimosa/], ['violet', /violet|heliotrope/], ['iris', /iris|orris/], ['geranium', /geranium|cyclamen|orchid/], ['lily', /lil(y|ies)|lotus/],
  ['sandalwood', /sandal/], ['cedar', /cedar|cypress|pine\b|fir\b|driftwood|cashmere wood|cashmeran|guaiac|rosewood|papyrus/], ['oud', /\boud\b|agar ?wood|\baoud\b|ebony/], ['birch', /birch/],
  ['rose-red', /damask|taif|red rose/], ['rose', /rose\b|peony|rose\s|carnation/], ['lavender', /lavand|lavender/],
  ['cinnamon', /cinnamon|cassia/], ['cardamom', /cardam/], ['clove', /clove/], ['nutmeg', /nutmeg|mace\b|cumin|spic/], ['ginger', /ginger|turmeric/], ['saffron', /saffron/],
  ['vanilla', /vanill/], ['tonka-bean', /tonka|coumarin/], ['coffee', /coffee/], ['cacao', /cacao|cocoa|chocolate/], ['almond', /almond|hazelnut|pistachio|praline|walnut|chestnut/], ['honey', /honey|rum\b|cognac|whisk/], ['sugar', /sugar|caramel|toffee|marshmallow|candy|cream|milk/],
  ['patchouli', /patchouli/], ['mint', /mint/], ['basil', /basil/], ['sage', /sage|rosemary|thyme|artemisia|eucalyptus|absinth/], ['tea', /\btea\b|mat[eé]\b|bamboo|green note|grass|leaf|leaves/], ['fig', /\bfig\b/],
  ['oakmoss', /moss|lichen/], ['vetiver', /vetiver|hay\b/], ['leather', /leather|suede|castoreum/], ['musk', /musk|powder|cashmere|aldehyd/], ['sea', /sea\b|marine|aqua|water|salt|ocean|ozon|calone/], ['cedar', /wood/],
];
const notePic = (n) => { const t = String(n).toLowerCase(); return '/brand/notes/' + ((NOTE_PICS.find((x) => x[1].test(t)) || ['other'])[0]) + '.webp'; };
// One row per layer. On a phone the row is wider than the screen on purpose: the cut-off card invites a swipe.
const noteRow = (title, list) => (!list.length ? '' : `<section class="nrow"><h3>${title}</h3><div class="nscroll" tabindex="0" role="list" aria-label="${title}">${list.map((n) => `<div class="nt" role="listitem"><img src="${notePic(n)}" alt="" width="72" height="72" loading="lazy" onerror="this.src='/brand/notes/other.webp'"><span>${esc(n)}</span></div>`).join('')}</div></section>`);
const noteRows = (n) => (n.top.length + n.heart.length + n.base.length ? `<div class="nrows">${noteRow('Top notes', n.top)}${noteRow('Heart notes', n.heart)}${noteRow('Base notes', n.base)}</div>` : '');
// a soft fade on the side where more notes are waiting
function bindNotes() { $$('.nscroll').forEach((e) => { const f = () => { const r = e.scrollWidth - e.clientWidth; e.parentNode.classList.toggle('more', e.scrollLeft < r - 4); e.parentNode.classList.toggle('back', e.scrollLeft > 4); }; e.addEventListener('scroll', f, { passive: true }); addEventListener('resize', f); f(); }); }
