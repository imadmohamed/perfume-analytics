'use strict';
// ================= 8. Session recordings =================
PAGES.recordings = { title: 'Session Recordings', render: dated(async (el, args, r) => {
  const d = await api('/recordings?' + qs({ ...r, limit: 100 }));
  el.innerHTML = `<div class="note">Only visitors who explicitly accepted <b>Session recordings</b> are recorded. Every input, password, OTP and card field is masked in the browser, payment and account pages are never recorded, and the server blanks any typed text again before storing. Recordings are deleted after ${'the retention period set in Privacy & Data'}.</div>
    <div class="grid" style="grid-template-columns:minmax(380px,1fr) 2fr"><div>${card('Recordings', table([{ k: 'started_at', label: 'Started', f: fmt.dt }, { k: 'visitor', label: 'Visitor' }, { k: 'duration_s', label: 'Length', r: 1, f: fmt.dur }, { k: 'first_path', label: 'Start page' }, { label: '', html: (x) => (x.converted ? pill('bought', 'g') : '') + pill(x.device || '') }], d.rows, { onRow: (x) => play(x.id), empty: 'No recordings yet. They appear when visitors accept session recording consent.' }))}</div>
    <div id="rp">${empty('Select a recording to replay it.')}</div></div>`;
  async function play(id) {
    $('#rp').innerHTML = '<p class="muted">Loading recording…</p>';
    const rec = await api('/recordings/' + encodeURIComponent(id)), meta = d.rows.find((x) => x.id === id);
    if (rec.events.length < 2) { $('#rp').innerHTML = card('Recording', `<p class="muted">This recording has too few events to replay (${rec.events.length}).</p>`); return; }
    $('#rp').innerHTML = card(`Recording ${esc(id.slice(0, 8))}`, `<div class="toolbar"><span>${meta ? esc(`${meta.channel || ''} · ${meta.device || ''} · ${meta.country || ''}`) : ''}</span><span class="sp"></span>${allowed('privacy.manage') ? '<button class="btn danger sm" id="rdel">Delete recording</button>' : ''}</div><div id="rpl" style="overflow:auto"></div>`);
    const w = Math.min($('#rp').clientWidth - 40, 900);
    try { new rrwebPlayer({ target: $('#rpl'), props: { events: rec.events, width: w, height: Math.round(w * 0.58), autoPlay: false, showController: true, skipInactive: true } }); } catch (e) { $('#rpl').innerHTML = `<p class="err">Could not render this recording: ${esc(e.message)}</p>`; }
    const del = $('#rdel'); if (del) del.onclick = async () => { if (confirm('Delete this recording permanently?')) { await api('/recordings/' + id, { method: 'DELETE' }); PAGES.recordings.render(el, []); } };
  }
  if (args[0]) play(args[0]);
}) };

// ================= 9. Abandoned carts =================
PAGES.carts = { title: 'Abandoned Carts', render: dated(async (el, _a, r, rerun) => {
  const d = await api('/carts?' + qs({ ...r, status: 'abandoned' })), s = d.summary;
  el.innerHTML = `<div class="kpis">${kpi('Abandoned carts', fmt.n(s.abandoned_carts))}${kpi('Value left behind', fmt.money(s.abandoned_value))}${kpi('Abandoned checkouts', fmt.n(s.abandoned_checkouts), 'reached checkout, did not pay')}${kpi('Recovered by reminders', fmt.n(s.recovered_orders), fmt.money(s.recovered_revenue) + ' revenue')}</div>
    <div class="note">A cart is "abandoned" after ${'the idle time set in Settings → segments'} with items and no order. Reminders go only to identified customers, only on channels they opted in to, and respect quiet hours and frequency caps. Anonymous carts are counted but cannot be contacted.</div>
    <div class="toolbar"><h2 style="margin:0">Abandoned carts</h2><span class="sp"></span>${csvLink('/carts', { ...r, status: 'abandoned' })}</div>
    ${table([{ k: 'abandoned_at', label: 'Abandoned', f: fmt.dt }, { label: 'Customer', html: (c) => (c.customer_id ? `<a href="#/journey/${esc(c.customer_id)}">${esc(c.customer_id)}</a> ${esc(c.customer)}` : '<span class="muted">Anonymous</span>') }, { k: 'items', label: 'Items' }, { k: 'value', label: 'Value', r: 1, f: fmt.money }, { k: 'contactable', label: 'Can contact' }, { k: 'reminders_sent', label: 'Reminders', r: 1 }, { label: '', html: (c) => (c.recovered ? pill('recovered', 'g') : c.customer_id && allowed('campaigns.manage') ? `<button class="btn sm" data-r="${esc(c.full_id)}">Send reminder</button>` : '') }], d.rows, { empty: 'No abandoned carts in this period.' })}
    <h2 style="margin-top:22px">Abandoned checkouts</h2>${table([{ k: 'abandoned_at', label: 'Abandoned', f: fmt.dt }, { label: 'Customer', html: (c) => (c.customer_id ? esc(c.customer_id) : '<span class="muted">Anonymous</span>') }, { k: 'step', label: 'Last step' }, { k: 'first_item', label: 'First item' }, { k: 'value', label: 'Value', r: 1, f: fmt.money }], d.checkouts, { empty: 'No abandoned checkouts in this period.' })}`;
  $$('[data-r]').forEach((b) => (b.onclick = async () => { b.disabled = true; try { const x = await api(`/carts/${b.dataset.r}/remind`, { method: 'POST' }); alert(x.note); rerun(); } catch (e) { alert(e.message); b.disabled = false; } }));
}) };

// ================= Products & stock =================
async function productForm(id, done) {
  const p = id ? await api('/products/' + encodeURIComponent(id)) : { name: '', brand: '', category: '', gender: 'Unisex', family: '', price: '', stock: 0, size_ml: 50, hue: 30, description: '', top_notes: '', heart_notes: '', base_notes: '', images: [], active: 1 };
  const F = (k, l, type = 'text', hint = '') => `<label>${l}<input data-f="${k}" type="${type}" ${type === 'number' ? 'step="any" min="0"' : ''} value="${esc(p[k] ?? '')}">${hint ? `<small class="muted">${hint}</small>` : ''}</label>`;
  openDrawer(`<h2>${id ? 'Edit product' : 'Add product'}</h2>
    <div class="form-grid">${F('name', 'Name *')}${F('brand', 'Brand *')}${F('price', 'Price *', 'number')}${F('stock', 'Stock (units)', 'number')}${F('size_ml', 'Size (ml)', 'number')}
    <label>Gender<select data-f="gender">${['Unisex', 'Women', 'Men'].map((g) => `<option ${p.gender === g ? 'selected' : ''}>${g}</option>`).join('')}</select></label>
    <label>How it sells<select data-f="preorder"><option value="0">Normal (from stock)</option><option value="1" ${p.preorder ? 'selected' : ''}>10 to 15 days delivery (not in stock)</option></select><small class="muted">10 to 15 days: the stock number is not used</small></label>
    ${F('category', 'Category', 'text', 'e.g. Women, Men, Oud & Attar, Niche')}${F('family', 'Fragrance family', 'text', 'e.g. Oud, Floral, Citrus, Woody, Amber')}
    ${F('top_notes', 'Top notes', 'text', 'comma separated')}${F('heart_notes', 'Heart notes', 'text', 'comma separated')}${F('base_notes', 'Base notes', 'text', 'comma separated')}
    ${F('hue', 'Bottle colour (0–360)', 'number', 'only used when there are no pictures')}
    <label>Visible in shop<select data-f="active"><option value="1" ${p.active ? 'selected' : ''}>Yes</option><option value="0" ${p.active ? '' : 'selected'}>No (hidden)</option></select></label></div>
    <div style="margin-top:14px"><b style="font-size:12px">Pictures</b> <small class="muted">First picture is the cover. In the shop the pictures slide automatically every 3 seconds. Up to 8.</small>
      <div id="pgal" style="display:flex;gap:10px;flex-wrap:wrap;margin:10px 0"></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><input type="file" id="pfile" accept="image/jpeg,image/png,image/webp" multiple style="display:none"><button class="btn" type="button" id="pup">Upload pictures</button><input id="plink" placeholder="or paste an https:// picture link" style="flex:1;min-width:180px"><button class="btn" type="button" id="padd2">Add link</button> <span id="pmsg"></span></div></div>
    <label style="display:block;margin-top:10px;font-weight:600;font-size:12px">Description<textarea data-f="description">${esc(p.description || '')}</textarea></label>
    <p style="margin-top:12px"><button class="btn primary" id="pfs">${id ? 'Save changes' : 'Add product'}</button> ${id ? '<button class="btn danger" id="pdel">Delete product</button>' : ''} <span id="pfm"></span></p>`);
  let imgs = (p.images || []).slice();
  const drawGal = () => {
    $('#pgal').innerHTML = imgs.length ? imgs.map((u, i) => `<div style="width:92px;text-align:center;font-size:11px"><div style="width:92px;height:110px;background:#eee;border:1px solid #ddd;overflow:hidden"><img src="${esc(u)}" style="width:100%;height:100%;object-fit:cover" alt=""></div>${i === 0 ? '<b>Cover</b>' : `<a href="#" data-mv="${i}">make cover</a>`} · <a href="#" data-rm="${i}">remove</a></div>`).join('') : '<span class="muted">No pictures yet. A drawn bottle is shown until you add one.</span>';
    $$('[data-rm]', $('#pgal')).forEach((a) => (a.onclick = (e) => { e.preventDefault(); imgs.splice(+a.dataset.rm, 1); drawGal(); }));
    $$('[data-mv]', $('#pgal')).forEach((a) => (a.onclick = (e) => { e.preventDefault(); const [x] = imgs.splice(+a.dataset.mv, 1); imgs.unshift(x); drawGal(); }));
  };
  drawGal();
  $('#pup').onclick = () => $('#pfile').click();
  $('#pfile').onchange = async (e) => {
    for (const file of [...e.target.files]) {
      if (imgs.length >= 8) { $('#pmsg').innerHTML = '<span class="err">Maximum 8 pictures</span>'; break; }
      if (file.size > 5 * 1024 * 1024) { $('#pmsg').innerHTML = `<span class="err">${esc(file.name)} is over 5 MB</span>`; continue; }
      $('#pmsg').textContent = 'Uploading ' + file.name + '…';
      try { const r = await fetch('/api/admin/uploads', { method: 'POST', credentials: 'include', headers: { 'content-type': file.type, 'x-admin-csrf': '1' }, body: file }); const j = await r.json(); if (!r.ok) throw new Error(j.error); imgs.push(j.url); drawGal(); $('#pmsg').innerHTML = ''; } catch (er) { $('#pmsg').innerHTML = `<span class="err">${esc(er.message)}</span>`; }
    }
    e.target.value = '';
  };
  $('#padd2').onclick = () => { const v = $('#plink').value.trim(); if (!v) return; if (!/^https:\/\//.test(v)) { $('#pmsg').innerHTML = '<span class="err">Link must start with https://</span>'; return; } if (imgs.length >= 8) return; imgs.push(v); $('#plink').value = ''; $('#pmsg').innerHTML = ''; drawGal(); };
  const pd = $('#pdel'); if (pd) pd.onclick = async () => {
    if (!confirm(`Delete "${$('[data-f=name]', $('#dbody')).value}" permanently?\n\nIt disappears from the shop, bags and wishlists. Past orders and analytics history are kept.\nTo only hide it, set "Visible in shop" to No and save.`)) return;
    try { await api('/products/' + encodeURIComponent(id), { method: 'DELETE' }); $('#drawer').hidden = true; done(); } catch (e) { $('#pfm').innerHTML = `<span class="err">${esc(e.message)}</span>`; }
  };
  $('#pfs').onclick = async () => {
    const body = {}; $$('[data-f]', $('#dbody')).forEach((x) => (body[x.dataset.f] = x.value));
    body.active = body.active === '1'; body.preorder = body.preorder === '1'; body.images = imgs;
    try { await api(id ? '/products/' + encodeURIComponent(id) : '/products', { method: id ? 'PUT' : 'POST', body }); $('#drawer').hidden = true; done(); } catch (e) { $('#pfm').innerHTML = `<span class="err">${esc(e.message)}</span>`; }
  };
}
// A settings box that is locked until Edit is clicked, so nothing changes by a slip of the hand. Cancel puts the old values back.
const lockButtons = '<p data-lock><button class="btn" data-l="edit">Edit</button><button class="btn primary" data-l="save" hidden>Save</button> <button class="btn" data-l="cancel" hidden>Cancel</button> <span data-l="msg" role="status"></span></p>';
function lockBox(box, save) {
  const f = $$('input,textarea', box), b = (k) => $(`[data-l=${k}]`, box); let was = f.map((x) => x.value);
  const lock = (on) => { f.forEach((x) => { x.disabled = on; }); b('edit').hidden = !on; b('save').hidden = b('cancel').hidden = on; };
  b('edit').onclick = () => { was = f.map((x) => x.value); b('msg').textContent = ''; lock(false); f[f.length - 1].focus(); };
  b('cancel').onclick = () => { f.forEach((x, i) => { x.value = was[i]; }); b('msg').textContent = ''; lock(true); };
  b('save').onclick = async () => { b('save').disabled = true; try { await save(); lock(true); b('msg').innerHTML = '<span class="ok">Saved and locked</span>'; } catch (e) { b('msg').innerHTML = `<span class="err">${esc(e.message)}</span>`; } b('save').disabled = false; };
  lock(true);
}
PAGES.products = { title: 'Products & Stock', render: dated(async (el, _a, r, rerun) => {
  const rows = await api('/products?' + qs(r));
  const can = allowed('inventory.manage');
  const n = rows.length, visible = rows.filter((p) => p.active).length, soldOut = rows.filter((p) => p.stock <= 0 && !p.preorder).length, low = rows.filter((p) => p.stock > 0 && p.stock <= 5).length;
  const units = rows.reduce((a, p) => a + Math.max(0, p.stock || 0), 0), value = rows.reduce((a, p) => a + Math.max(0, p.stock || 0) * (p.price || 0), 0);
  el.innerHTML = `<div class="kpis">${kpi('Total products', fmt.n(n), 'in the catalogue')}${kpi('Visible in shop', fmt.n(visible), `${fmt.n(n - visible)} hidden`)}${kpi('Sold out', fmt.n(soldOut), `${fmt.n(low)} low (5 or fewer)`)}${kpi('Units in stock', fmt.n(units), 'all products')}${kpi('Stock value', fmt.money(value), 'at shop prices')}</div>
    <div class="toolbar"><span class="muted">Product interest from views, wishlist and cart events in the selected period; stock is the live inventory used by the store.</span><span class="sp"></span>${can ? '<button class="btn primary" id="padd">+ Add product</button>' : ''}${csvLink('/products', r)}</div>
    ${table([{ k: 'name', label: 'Product' }, { k: 'family', label: 'Family' }, { label: 'Shop', html: (p) => (p.active ? pill('visible', 'g') : pill('hidden')) + (p.preorder ? ' ' + pill('10 to 15 days', 'y') : '') }, { k: 'price', label: 'Price', r: 1, f: fmt.money }, { k: 'stock', label: 'Stock', r: 1 }, { k: 'views', label: 'Views', r: 1 }, { k: 'wishlist', label: 'Wishlist', r: 1 }, { k: 'add_to_cart', label: 'Add to cart', r: 1 }, { k: 'view_to_cart', label: 'View→cart %', r: 1 }, { k: 'units_sold', label: 'Sold', r: 1 }, { k: 'revenue', label: 'Revenue', r: 1, f: fmt.money }, { k: 'waiting_back_in_stock', label: 'Waiting for restock', r: 1 }, { label: '', html: (p) => (can ? `<button class="btn sm" data-edit="${esc(p.id)}">Edit</button>` : '') }], rows)}
    <p class="muted">Raising stock from 0 queues back-in-stock notifications to customers who asked to be told. Products you hide stay in the data but disappear from the shop.</p>`;
  if (allowed('settings.manage')) {
    const a = await api('/stock-alert'), box = document.createElement('div'); box.className = 'card'; box.style.marginTop = '14px';
    box.innerHTML = `<h3 style="margin-top:0">Low stock</h3>${a.mail_ready ? '' : '<div class="note err">The mailbox is not connected, so no email can go out yet.</div>'}
      <div class="form-grid"><label>Show "Low stock" in the shop at<input id="sl" type="number" min="0" max="50" value="${a.low_tag_at}"></label><label>Send the email when stock is<input id="sa" type="number" min="0" max="50" value="${a.alert_at}"></label></div>
      <label style="display:block;margin-top:10px">Send the email to (one address per line)<textarea id="se" rows="4" style="width:100%">${esc(a.emails.join('\n'))}</textarea></label>
      ${lockButtons}
      <p class="muted">Each person gets one email when a perfume falls to that number, and another only after you restock and it falls again. The words are in Marketing, template "stock_low".</p>
      ${a.recent.length ? table([{ label: 'When', html: (m) => fmt.dt(m.ts) }, { k: 'product', label: 'Perfume' }, { k: 'stock', label: 'Stock', r: 1 }, { k: 'email', label: 'To' }, { label: 'Email', html: (m) => pill(m.status, m.status === 'sent' ? 'g' : '') + (m.error && m.status !== 'sent' ? ` <span class="err">${esc(m.error)}</span>` : '') }], a.recent) : '<p class="muted">No stock email sent yet.</p>'}`;
    el.append(box);
    lockBox(box, () => api('/settings/stock_alert', { method: 'PUT', body: { low_tag_at: +$('#sl').value, alert_at: +$('#sa').value, emails: $('#se').value.split(/[\s,;]+/).filter(Boolean) } }));
  }
  const add = $('#padd'); if (add) add.onclick = () => productForm(null, rerun);
  $$('[data-edit]').forEach((b) => (b.onclick = () => productForm(b.dataset.edit, rerun)));
}) };

// ================= Orders =================
const ORDER_PILL = { confirmed: 'b', packed: 'b', shipped: 'b', out_for_delivery: 'b', delivered: 'g', cancelled: '' };
const sentList = (title, list, o, can, ch) => { const cap = (t) => t[0].toUpperCase() + t.slice(1).replaceAll('_', ' '); return `<b style="font-size:12px">${title}</b>${list.length ? list.map((m) => `<div style="margin-top:4px">${esc(cap(m.kind.replace('order_', '').replace('confirmation', 'confirmed')))}: ${pill(m.status === 'dry_run' ? 'not connected' : m.status, m.status === 'sent' ? 'g' : '')} <span class="err">${esc(m.error || '')}</span>${can && ['failed', 'dry_run', 'skipped'].includes(m.status) ? ` <button class="btn sm" data-again="${ch}" data-order="${esc(o.order_id)}" data-id="${m.id}">Send again</button>` : ''}</div>`).join('') : '<div class="muted">none</div>'}`; };
PAGES.orders = { title: 'Orders', render: async (el) => {
  $('#filters').innerHTML = '';
  const st = PAGES.orders.st || '';
  const load = async () => {
    const d = await api('/orders' + (st ? '?status=' + st : '')), can = allowed('inventory.manage'), cap = (s) => (s[0].toUpperCase() + s.slice(1)).replaceAll('_', ' ');
    const all = Object.values(d.counts).reduce((a, b) => a + b, 0);
    el.innerHTML = `<div class="kpis">${kpi('All orders', fmt.n(all))}${d.statuses.map((s) => kpi(cap(s), fmt.n(d.counts[s] || 0), s === 'confirmed' ? 'waiting for you' : '')).join('')}${d.counts.awaiting_payment ? kpi('Awaiting payment', fmt.n(d.counts.awaiting_payment), 'card not paid yet') : ''}</div>
      <div id="smsacc"></div>
      <div class="toolbar"><label>Show <select id="ost"><option value="">All</option>${d.statuses.map((s) => `<option value="${s}" ${s === st ? 'selected' : ''}>${cap(s)}</option>`).join('')}</select></label><span class="muted">A new order and every status change send the customer an email (once per status). Delivered also asks for feedback.</span><span class="sp"></span><button class="btn" id="oref">Refresh</button></div>
      <div id="omsg"></div>
      ${d.rows.length ? d.rows.map((o) => `<div class="card" style="margin-bottom:12px"><div class="toolbar" style="margin:0 0 8px"><b>${esc(o.order_id)}</b> ${pill(o.status.replaceAll('_', ' '), ORDER_PILL[o.status])}${o.preorder ? ' ' + pill('10 to 15 days', 'y') : ''}${o.due_by ? ` <b>${o.due_by < Date.now() ? 'LATE, was due' : 'deliver by'} ${new Date(o.due_by).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</b>` : ''} <span class="muted">${fmt.dt(o.created_at)}</span><span class="sp"></span><b>${fmt.money(o.total)}</b> <span class="muted">${o.payment_method === 'cod' ? 'Cash on delivery' : `Card · ${esc(({ paid: 'paid', paid_after_cancel: 'PAID AFTER CANCEL', wrong_amount: 'WRONG AMOUNT', chargedback: 'CHARGED BACK' })[o.payment_status] || 'not paid')}${o.payment_ref ? ' · PayHere ' + esc(o.payment_ref) : ''}`}</span></div>${['paid_after_cancel', 'wrong_amount', 'chargedback'].includes(o.payment_status) || (o.status === 'cancelled' && o.payment_status === 'paid') ? '<div class="note err">Money problem: check this payment in your PayHere account and refund the customer there if needed. This site cannot send refunds.</div>' : ''}
        <div class="grid g2"><div>${o.items.map((i) => `<div>${i.qty} × ${esc(i.name)} <span class="muted">${fmt.money(i.price * i.qty)}</span></div>`).join('')}<div class="muted">Delivery ${o.shipping ? fmt.money(o.shipping) : 'free'}</div></div>
        <div><b>${esc(o.name || 'Name removed')}</b><br>${o.phone ? `<a href="tel:${esc(o.phone)}">${esc(o.phone)}</a>` : '<span class="muted">no phone</span>'}<br>${esc(o.address)}${o.customer_id ? `<br><a href="#/journey/${esc(o.customer_id)}">Customer ${esc(o.customer_id)}</a>` : ''}</div></div>
        <div class="toolbar" style="margin:10px 0 0"><div>${sentList('Email to customer', o.mail, o, can, 'mail')}</div>${o.sms.length ? `<div>${sentList('SMS to customer', o.sms, o, can && !d.sms_off, 'sms')}</div>` : ''}<span class="sp"></span>
        ${o.status === 'delivered' && o.final ? '<span><b>Delivered</b> <span class="muted">final, cannot be changed</span></span>' : can && o.status !== 'cancelled' ? `<label>Status <select data-st="${esc(o.order_id)}" data-was="${esc(o.status)}">${(['awaiting_payment', 'delivered'].includes(o.status) ? [o.status, 'cancelled'] : d.statuses).map((s) => `<option value="${s}" ${s === o.status ? 'selected' : ''}>${cap(s)}</option>`).join('')}</select></label>` : ''}</div></div>`).join('') : empty('No orders yet.')}`;
    $('#ost').onchange = () => { PAGES.orders.st = $('#ost').value; PAGES.orders.render(el); };
    $('#oref').onclick = () => PAGES.orders.render(el);
    const fail = (e) => { $('#omsg').innerHTML = `<div class="note err">${esc(e.message)}</div>`; };
    $$('[data-st]').forEach((s) => (s.onchange = async () => {
      const ask = { cancelled: ['<b>Cancel this order?</b> The items go back into stock, the customer gets an email, and it cannot be reopened.', 'danger', 'Yes, cancel order', 'Keep order'],
        delivered: ['<b>Did the customer receive it?</b> Delivered is the last step. After this the status cannot be changed, and the customer gets the feedback email.', 'primary', 'Yes, delivered', 'Not yet'] }[s.value];
      if (ask) { // asked inside the page, so it also works where browser pop-ups are blocked
        const box = document.createElement('div'); box.className = 'note'; box.style.marginTop = '10px';
        box.innerHTML = `${ask[0]}<br><button class="btn ${ask[1]}" style="margin:8px 6px 0 0" data-y>${ask[2]}</button><button class="btn" data-n>${ask[3]}</button>`;
        s.closest('.card').append(box); s.disabled = true;
        const yes = await new Promise((ok) => { box.querySelector('[data-y]').onclick = () => ok(true); box.querySelector('[data-n]').onclick = () => ok(false); });
        box.remove(); s.disabled = false; if (!yes) { s.value = s.dataset.was; return; }
      }
      s.disabled = true;
      try { await api(`/orders/${encodeURIComponent(s.dataset.st)}/status`, { method: 'PUT', body: { status: s.value } }); PAGES.orders.render(el); } catch (e) { s.disabled = false; s.value = s.dataset.was; fail(e); }
    }));
    $$('[data-again]').forEach((b) => (b.onclick = async () => { b.disabled = true; try { await api(`/orders/${encodeURIComponent(b.dataset.order)}/resend-${b.dataset.again}`, { method: 'POST', body: { id: +b.dataset.id } }); PAGES.orders.render(el); } catch (e) { b.disabled = false; fail(e); } }));
    if (allowed('settings.manage')) api('/order-alert').then((a) => {
      const box = document.createElement('div'); box.className = 'card'; box.style.marginTop = '14px';
      box.innerHTML = `<h3 style="margin-top:0">Email me when a new order comes</h3>${a.mail_ready ? '' : '<div class="note err">The mailbox is not connected, so no email can go out yet.</div>'}
        <label style="display:block">Send to (one address per line)<textarea id="oae" rows="3" style="width:100%">${esc(a.emails.join('\n'))}</textarea></label>
        ${lockButtons}<p class="muted">Cash orders: at once. Card orders: after the payment is confirmed. Leave the box empty to stop.</p>
        ${a.recent.length ? table([{ label: 'When', html: (m) => fmt.dt(m.ts) }, { k: 'order_id', label: 'Order' }, { k: 'email', label: 'To' }, { label: 'Email', html: (m) => pill(m.status, m.status === 'sent' ? 'g' : '') + (m.error && m.status !== 'sent' ? ` <span class="err">${esc(m.error)}</span>` : '') }], a.recent) : ''}`;
      el.append(box);
      lockBox(box, () => api('/settings/order_alert', { method: 'PUT', body: { emails: $('#oae').value.split(/[\s,;]+/).filter(Boolean) } }));
    }).catch(() => {});
    if (can) api('/sms/account').then((a) => { const x = $('#smsacc'); if (!x) return; if (a.off) { x.remove(); return; } x.innerHTML = a.error ? `<div class="note"><b>Notify.lk problem:</b> <span class="err">${esc(a.error)}</span></div>` : a.sender_id !== undefined ? `<div class="note">Notify.lk: ${a.active ? 'active' : '<b>not active</b>'} · balance <b>LKR ${esc(String(a.balance ?? '?'))}</b> · sender ID <b>${esc(a.sender_id || 'missing')}</b></div>` : '<div class="note">SMS is not connected.</div>'; }).catch(() => {});
  };
  el.innerHTML = '<p class="muted">Loading…</p>'; try { await load(); } catch (e) { el.innerHTML = `<div class="empty err">${esc(e.message)}</div>`; }
} };

PAGES.blog = { title: 'Blog', render: async (el) => {
  $('#filters').innerHTML = ''; const d = await api('/posts'), drafts = d.rows.filter((p) => p.status === 'draft').length;
  const state = (p) => (p.live ? pill('live', 'g') : p.status === 'published' ? pill('goes live ' + fmt.dt(p.publish_at), 'b') : pill('draft, waiting for you', 'y'));
  el.innerHTML = `<div class="toolbar"><button class="btn primary" id="bn">Write an article</button>${drafts ? `<button class="btn" id="ba">Approve all ${drafts} drafts, one per day</button>` : ''}<span class="sp"></span><a class="btn" href="/blog" target="_blank" rel="noopener">Open the blog</a></div>
    <p class="muted">Read each draft before you approve it. An approved article goes live by itself on its date.</p><div id="bm"></div>
    ${d.rows.length ? d.rows.map((p) => `<div class="card" style="margin-bottom:12px"><div class="toolbar" style="margin:0">${p.cover ? `<img src="${esc(p.cover)}" alt="" style="width:120px;height:63px;object-fit:cover">` : ''}<div style="flex:1;min-width:200px"><b>${esc(p.title)}</b><div class="muted">${fmt.n(p.words)} words · /blog/${esc(p.slug)}</div>${state(p)}</div>${p.live ? `<a class="btn sm" href="/blog/${esc(p.slug)}" target="_blank" rel="noopener">View</a>` : ''}<button class="btn sm" data-bp="${p.id}">Read and edit</button></div></div>`).join('') : empty('No articles yet.')}`;
  const again = () => PAGES.blog.render(el), fail = (e, w = '#bm') => { $(w).innerHTML = `<div class="note err">${esc(e.message)}</div>`; };
  const ba = $('#ba'); if (ba) ba.onclick = async () => { ba.disabled = true; try { await api('/posts/approve-all', { method: 'POST' }); again(); } catch (e) { ba.disabled = false; fail(e); } };
  const edit = (p) => {
    const loc = (ms) => (ms ? new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : ''); let cover = p.cover || '';
    openDrawer(`<h2>${p.id ? 'Edit article' : 'New article'}</h2><label style="display:block;font-weight:600;font-size:12px">Title<input id="pt" value="${esc(p.title || '')}" maxlength="120" style="width:100%"></label>
      <label style="display:block;margin-top:10px;font-weight:600;font-size:12px">Short description for Google <span class="muted" id="pdc"></span><textarea id="pd" rows="2" maxlength="200" style="width:100%">${esc(p.description || '')}</textarea></label>
      <label style="display:block;margin-top:10px;font-weight:600;font-size:12px">Article<textarea id="pb" rows="18" style="width:100%;font:14px/1.6 'Inter Tight',system-ui">${esc(p.body || '')}</textarea></label>
      <p class="muted">## Heading · - list · 1. numbered list · **bold** · [link text](/product/9-pm)</p>
      <div class="toolbar"><input type="file" id="pc" accept="image/jpeg,image/png,image/webp" style="display:none"><button class="btn" id="pcb" type="button">Cover picture</button><img id="pci" alt="" style="height:52px;${cover ? '' : 'display:none'}" src="${esc(cover)}"><span id="pcm"></span></div>
      <div style="margin-top:10px"><b style="font-size:12px">Show these products under the article</b><br>${d.products.map((x) => `<label style="margin-right:14px"><input type="checkbox" data-pp="${esc(x.id)}" ${(p.products || []).includes(x.id) ? 'checked' : ''}> ${esc(x.brand)} ${esc(x.name)}</label>`).join('')}</div>
      <div class="toolbar"><label>Web address /blog/<input id="ps" value="${esc(p.slug || '')}" placeholder="made from the title"></label><label>Go live on <input type="datetime-local" id="pa" value="${loc(p.publish_at)}"></label></div>
      <div class="toolbar"><button class="btn primary" id="pp">${p.status === 'published' ? 'Save' : 'Approve and publish'}</button><button class="btn" id="psd">${p.status === 'published' ? 'Take offline (back to draft)' : 'Save draft'}</button><button class="btn" id="pv">Preview</button>${p.id ? '<button class="btn danger" id="px">Delete</button>' : ''}</div><div id="pm"></div><div id="pvb" style="font-size:16px;line-height:1.65"></div>`);
    const cnt = () => { $('#pdc').textContent = `(${$('#pd').value.length} letters, best 110 to 155)`; }; cnt(); $('#pd').oninput = cnt;
    $('#pcb').onclick = () => $('#pc').click();
    $('#pc').onchange = async (e) => { const f = e.target.files[0]; if (!f) return; $('#pcm').textContent = 'Uploading…'; try { const r = await fetch('/api/admin/uploads', { method: 'POST', credentials: 'include', headers: { 'content-type': f.type, 'x-admin-csrf': '1' }, body: f }), j = await r.json(); if (!r.ok) throw new Error(j.error); cover = j.url; $('#pci').src = cover; $('#pci').style.display = ''; $('#pcm').textContent = ''; } catch (er) { $('#pcm').innerHTML = `<span class="err">${esc(er.message)}</span>`; } };
    $('#pv').onclick = async () => { try { $('#pvb').innerHTML = '<hr>' + (await api('/posts/preview', { method: 'POST', body: { body: $('#pb').value } })).html; $('#pvb').scrollIntoView({ behavior: 'smooth' }); } catch (e) { fail(e, '#pm'); } };
    const save = async (status) => { try { const t = $('#pa').value; await api('/posts' + (p.id ? '/' + p.id : ''), { method: p.id ? 'PUT' : 'POST', body: { title: $('#pt').value, description: $('#pd').value, body: $('#pb').value, slug: $('#ps').value, cover, products: $$('[data-pp]').filter((x) => x.checked).map((x) => x.dataset.pp), publish_at: t ? new Date(t).getTime() : null, status } }); $('#drawer').hidden = true; again(); } catch (e) { fail(e, '#pm'); } };
    $('#pp').onclick = () => save('published'); $('#psd').onclick = () => save('draft');
    const px = $('#px'); if (px) px.onclick = () => { $('#pm').innerHTML = '<div class="note"><b>Delete this article for good?</b> <button class="btn danger sm" id="py">Yes, delete</button></div>'; $('#py').onclick = async () => { try { await api('/posts/' + p.id, { method: 'DELETE' }); $('#drawer').hidden = true; again(); } catch (e) { fail(e, '#pm'); } }; };
  };
  $('#bn').onclick = () => edit({}); $$('[data-bp]').forEach((b) => (b.onclick = () => edit(d.rows.find((p) => p.id === +b.dataset.bp))));
} };
PAGES.reviews = { title: 'Customer Feedback', render: async (el) => {
  $('#filters').innerHTML = ''; const st = PAGES.reviews.st ?? '', can = allowed('inventory.manage');
  const d = await api('/reviews' + (st ? '?status=' + st : '')); const c = d.counts, NAME = { pending: 'Waiting for you', approved: 'Shown in shop', rejected: 'Hidden' };
  setBadge(c.pending || 0);
  el.innerHTML = `<div class="kpis">${Object.keys(NAME).map((k) => kpi(NAME[k], fmt.n(c[k] || 0))).join('')}</div>
    <div class="toolbar"><label>Show <select id="rst"><option value="">All</option>${Object.entries(NAME).map(([k, l]) => `<option value="${k}" ${k === st ? 'selected' : ''}>${l}</option>`).join('')}</select></label><span class="muted">Only real buyers can write, through the link in their Delivered email. Nothing appears in the shop until you accept it. After that you can still hide it, show it again or delete it.</span></div><div id="rmsg"></div>
    ${d.rows.length ? d.rows.map((r) => `<div class="card" style="margin-bottom:12px"><div class="toolbar" style="margin:0 0 8px"><span style="color:#5F452B;font-size:17px;letter-spacing:2px" role="img" aria-label="${r.rating} out of 5 stars">${'★'.repeat(r.rating)}<span style="color:#DCCDB7">${'★'.repeat(5 - r.rating)}</span></span> <b>${esc(r.product)}</b> ${pill(NAME[r.status], r.status === 'approved' ? 'g' : r.status === 'pending' ? 'y' : '')}<span class="sp"></span><span class="muted">${fmt.dt(r.created_at)}</span></div>
      <p style="white-space:pre-line;overflow-wrap:anywhere;margin:0 0 8px">${r.text ? esc(r.text) : '<span class="muted">Stars only, no words</span>'}</p>${r.photos.length ? `<div style="display:flex;gap:12px;flex-wrap:wrap;margin:0 0 10px">${r.photos.map((n) => `<div style="text-align:center;font-size:12px"><a href="/api/admin/reviews/photo/${n}" target="_blank" rel="noopener"><img src="/api/admin/reviews/photo/${n}" alt="Picture from the customer" style="width:110px;height:110px;object-fit:cover;display:block;border:1px solid #DCCDB7"></a>${can ? `<a href="#" data-rpx="${n}" data-id="${r.id}">remove picture</a>` : ''}</div>`).join('')}</div>` : ''}<div class="toolbar" style="margin:0"><span class="muted">${esc(r.name)} · order ${esc(r.order_id)}</span><span class="sp"></span>${can ? `${r.status !== 'approved' ? `<button class="btn primary sm" data-rv="${r.id}" data-to="approved">${r.status === 'rejected' ? 'Show in shop' : 'Accept and show'}</button>` : ''} ${r.status !== 'rejected' ? `<button class="btn sm" data-rv="${r.id}" data-to="rejected">${r.status === 'approved' ? 'Hide from shop' : 'Do not show'}</button>` : ''} <button class="btn danger sm" data-rdel="${r.id}">Delete</button>` : ''}</div></div>`).join('') : empty(st === 'pending' ? 'No new feedback waiting.' : 'No feedback here yet.')}`;
  const act = async (b, path) => { b.disabled = true; try { await api(path, { method: 'DELETE' }); PAGES.reviews.render(el); } catch (e) { b.disabled = false; $('#rmsg').innerHTML = `<div class="note err">${esc(e.message)}</div>`; } };
  $$('[data-rdel]').forEach((b) => (b.onclick = () => { if (confirm('Delete this feedback for good?\n\nWords, stars and pictures are gone and cannot be brought back. To only take it off the shop, use "Hide from shop".')) act(b, '/reviews/' + b.dataset.rdel); }));
  $$('[data-rpx]').forEach((b) => (b.onclick = (e) => { e.preventDefault(); if (confirm('Delete this picture? The words and stars stay.')) act(b, `/reviews/${b.dataset.id}/photo/${b.dataset.rpx}`); }));
  $('#rst').onchange = () => { PAGES.reviews.st = $('#rst').value; PAGES.reviews.render(el); };
  $$('[data-rv]').forEach((b) => (b.onclick = async () => { b.disabled = true; try { await api('/reviews/' + b.dataset.rv, { method: 'PUT', body: { status: b.dataset.to } }); PAGES.reviews.render(el); } catch (e) { b.disabled = false; $('#rmsg').innerHTML = `<div class="note err">${esc(e.message)}</div>`; } }));
} };
// number of new feedbacks beside the menu name
const setBadge = (n) => { const a = $('#nav a[data-k=reviews]'); if (a) a.innerHTML = 'Customer Feedback' + (n ? ` <span class="pill r">${n}</span>` : ''); };

// ================= 5. Customer profiles =================
const cpill = (on, t) => pill(t, on ? 'g' : '');
function profileHtml(p) {
  const s = p.stats, c = p.consent;
  return `<h2>${esc(p.customer_id)} · ${esc(p.name)}</h2><p>${esc(p.email)} · ${esc(p.phone || 'no phone')}</p><p>${segPills(p.segments)}</p>
  <div class="kpis">${kpi('Total spent', fmt.money(s.spent), `${s.orders} order(s)`)}${kpi('Avg order value', fmt.money(s.aov))}${kpi('Total visits', fmt.n(s.visits), `${p.linked_devices} linked device(s)`)}${kpi('Browsing time', fmt.dur(s.active_ms / 1000))}${kpi('First visit', fmt.date(s.first_visit))}${kpi('Last visit', fmt.date(s.last_visit))}${kpi('Interest score', p.interest.score)}${kpi('Customer since', fmt.date(p.created_at), esc(p.registered_via || ''))}</div>
  <div class="grid g2">${card('Acquisition & attribution', `<p><b>Acquired via:</b> ${esc(p.acquisition.channel || 'unknown')} · ${esc(p.acquisition.source || '–')} / ${esc(p.acquisition.medium || '–')}${p.acquisition.campaign ? ' · ' + esc(p.acquisition.campaign) : ''}</p><p class="muted">First landing: ${esc(p.acquisition.landing || '–')}</p>${table([{ k: 'campaign', label: 'Campaign (last non-direct)' }, { label: 'Source', html: (x) => esc(x.source + '/' + x.medium) }, { k: 'orders', label: 'Orders', r: 1 }, { k: 'revenue', label: 'Revenue', r: 1, f: fmt.money }], p.campaign_attribution, { empty: 'No campaign-attributed orders.' })}`)}
  ${card('Marketing consent', `${cpill(c.email, 'Email')}${cpill(c.sms, 'SMS')}${cpill(c.whatsapp, 'WhatsApp')}${cpill(c.ads, 'Ad audiences')}${cpill(c.profiling, 'Browsing linked to profile')}<p class="muted">Last changed ${fmt.dt(c.updated_at)}. Messages are only sent on channels shown in green.</p><h3>Stated preferences</h3><p>${(p.prefs.families || []).map((x) => pill(x)).join('') || '<span class="muted">none given</span>'} ${(p.prefs.notes || []).map((x) => pill(x, 'b')).join('')}${p.prefs.gender ? pill(p.prefs.gender) : ''}</p>
   <h3>Inferred from behaviour</h3><p>${p.interest.families.map((x) => pill(`${x.key} ${x.score}`, 'y')).join('') || '<span class="muted">none yet</span>'}</p><p>${p.interest.notes.map((x) => pill(x.key, 'b')).join('')}</p>`)}</div>
  <div class="grid g2">${card('Products viewed', table([{ k: 'name', label: 'Product' }, { k: 'views', label: 'Views', r: 1 }, { k: 'last_viewed', label: 'Last', f: fmt.ago }], p.viewed, { empty: 'No linked product views.' }))}
  ${card('Wishlist & abandoned cart', `<h3>Wishlist</h3>${p.wishlist.map((w) => pill(w.name || w.id, 'r')).join('') || '<span class="muted">empty</span>'}<h3 style="margin-top:12px">Abandoned cart</h3>${table([{ k: 'name', label: 'Product' }, { k: 'qty', label: 'Qty', r: 1 }, { k: 'price', label: 'Price', r: 1, f: fmt.money }, { k: 'reminders_sent', label: 'Reminders', r: 1 }], p.abandoned_cart, { empty: 'No abandoned cart.' })}`)}</div>
  ${card('Order history', table([{ k: 'public_id', label: 'Order' }, { k: 'created_at', label: 'Date', f: fmt.dt }, { label: 'Items', html: (o) => esc(o.items.map((i) => `${i.qty}× ${i.name}`).join(', ')) }, { k: 'total', label: 'Total', r: 1, f: fmt.money }, { k: 'status', label: 'Status' }, { k: 'lnd_campaign', label: 'Campaign' }], p.orders, { empty: 'No orders yet.' }))}
  <p style="margin-top:12px"><a class="btn primary" href="#/journey/${esc(p.customer_id)}" onclick="$('#drawer').hidden=true">Open full journey timeline</a></p>`;
}
PAGES.customers = { title: 'Customer Profiles', async render(el) {
  const f = App.state.cust || (App.state.cust = { sort: 'created', page: 1 });
  const segs = (await api('/segments')).segments;
  el.innerHTML = `${App.me.role === 'analyst' ? '' : ''}<div class="toolbar"><input id="cq" placeholder="Search by CUS-id, exact email or phone" value="${esc(f.q || '')}" style="min-width:300px"><select id="cs"><option value="">All segments</option>${segs.map((s) => `<option value="${s.key}">${esc(s.label)}</option>`).join('')}</select>
    <select id="cc"><option value="">Any consent</option><option value="email">Email opt-in</option><option value="sms">SMS opt-in</option><option value="whatsapp">WhatsApp opt-in</option><option value="ads">Ad audience opt-in</option></select>
    <select id="co"><option value="created">Newest</option><option value="spent">Highest spend</option><option value="orders">Most orders</option><option value="last_visit">Last visit</option></select><span class="sp"></span><span id="ccsv"></span></div><div id="cb"></div>`;
  $('#cs').value = f.segment || ''; $('#cc').value = f.consent || ''; $('#co').value = f.sort;
  const load = async () => {
    Object.assign(f, { q: $('#cq').value, segment: $('#cs').value, consent: $('#cc').value, sort: $('#co').value });
    const p = { q: f.q, segment: f.segment, consent: f.consent, sort: f.sort, page: f.page, limit: 50 }, d = await api('/customers?' + qs(p));
    $('#ccsv').innerHTML = allowed('export.pii') ? csvLink('/customers', p) : '';
    $('#cb').innerHTML = `<p class="muted">${fmt.n(d.total)} customers${App.me.perms.includes('*') || allowed('customers.read_pii') ? '' : ''}</p>` + table([{ k: 'customer_id', label: 'ID' }, { k: 'name', label: 'Name' }, { k: 'email', label: 'Email' }, { k: 'phone', label: 'Phone' }, { k: 'orders', label: 'Orders', r: 1 }, { k: 'total_spent', label: 'Spent', r: 1, f: fmt.money }, { k: 'aov', label: 'AOV', r: 1, f: fmt.money }, { k: 'visits', label: 'Visits', r: 1 }, { k: 'total_browsing_min', label: 'Browsing (min)', r: 1 }, { k: 'last_visit', label: 'Last visit', f: fmt.ago }, { label: 'Acquired via', html: (c) => esc(c.acquisition_channel) }, { k: 'marketing_consent', label: 'Consent' }, { label: 'Segments', html: (c) => segPills(c.segments) }], d.rows, { onRow: async (c) => openDrawer(profileHtml(await api('/customers/' + c.customer_id))), empty: 'No customers match. Customers are created when someone registers, enquires or checks out.' });
  };
  $('#cq').onkeydown = (e) => { if (e.key === 'Enter') { f.page = 1; load(); } }; ['cs', 'cc', 'co'].forEach((i) => ($('#' + i).onchange = () => { f.page = 1; load(); }));
  await load();
} };

// ================= 12. Segments =================
PAGES.segments = { title: 'Customer Segments', async render(el) {
  const d = await api('/segments');
  el.innerHTML = `<div class="toolbar"><span class="muted">Last recomputed: ${d.last_computed ? fmt.ago(d.last_computed) : 'never'} · recomputed automatically every 5 minutes. Rules and thresholds are editable in Settings.</span><span class="sp"></span>${allowed('campaigns.manage') ? '<button class="btn primary" id="rc">Recompute now</button>' : ''}</div>
    <div class="grid g3">${d.segments.map((s) => `<div class="card" style="cursor:pointer" data-seg="${s.key}"><h2>${esc(s.label)}</h2><div style="font-size:30px;font-weight:700">${fmt.n(s.members)}</div><small>${fmt.n(s.identified_customers)} identified · ${fmt.n(s.anonymous)} anonymous</small><p class="muted" style="margin:8px 0 0">${esc(s.rule)}</p>${s.lifetime_revenue ? `<small>Lifetime revenue ${fmt.money(s.lifetime_revenue)}</small>` : ''}</div>`).join('')}</div><div id="sm"></div>`;
  const rc = $('#rc'); if (rc) rc.onclick = async () => { rc.disabled = true; await api('/segments/recompute', { method: 'POST' }); PAGES.segments.render(el); };
  $$('[data-seg]').forEach((c) => (c.onclick = async () => {
    const key = c.dataset.seg, m = await api(`/segments/${key}/members?limit=100`);
    $('#sm').innerHTML = card(`${SEGLABEL[key]} · ${fmt.n(m.total)} members`, `<div class="toolbar">${allowed('export.pii') ? csvLink(`/segments/${key}/members`, {}) : ''}${allowed('campaigns.manage') ? `<button class="btn" id="mk">Create campaign for this segment</button>` : ''}</div>` + table([{ k: 'type', label: 'Type' }, { k: 'id', label: 'ID' }, { k: 'name', label: 'Name' }, { k: 'email', label: 'Email' }, { k: 'orders', label: 'Orders', r: 1 }, { k: 'total_spent', label: 'Spent', r: 1, f: fmt.money }, { k: 'visits', label: 'Visits', r: 1 }, { k: 'interest_score', label: 'Interest', r: 1 }, { k: 'last_seen', label: 'Last seen', f: fmt.ago }, { k: 'in_segment_since', label: 'In segment since', f: fmt.date }, { k: 'marketing_consent', label: 'Consent' }], m.rows));
    $('#sm').scrollIntoView({ behavior: 'smooth' }); const mk = $('#mk'); if (mk) mk.onclick = () => { App.state.mk = { tab: 'campaigns', segment: key }; save(); location.hash = '#/marketing'; };
  }));
} };

// ================= Marketing automation =================
PAGES.marketing = { title: 'Marketing Automation', render: dated(async (el, _a, r) => {
  const st = App.state.mk || (App.state.mk = { tab: 'overview' });
  const tabs = [['overview', 'Overview & rules'], ['campaigns', 'Campaigns'], ['templates', 'Templates'], ['outbox', 'Outbox'], ['audiences', 'Ad audiences']];
  el.innerHTML = `<div class="tabs">${tabs.map(([k, l]) => `<button data-tab="${k}" class="${st.tab === k ? 'on' : ''}">${l}</button>`).join('')}</div><div id="mb"></div>`;
  $$('[data-tab]').forEach((b) => (b.onclick = () => { st.tab = b.dataset.tab; save(); PAGES.marketing.render(el, []); }));
  const mb = $('#mb');
  if (st.tab === 'overview') {
    const d = await api('/marketing/overview?' + qs(r)), o = d.opt_in, a = d.automation;
    mb.innerHTML = `<div class="note">Delivery providers: email <b>${d.providers.email}</b>, SMS <b>${d.providers.sms}</b>, WhatsApp <b>${d.providers.whatsapp}</b>. "dry-run" means messages are fully generated, consent-checked and logged in the Outbox but not transmitted, until SMTP / Twilio / WhatsApp Cloud credentials are set as environment variables.</div>
      <div class="kpis">${kpi('Customers', fmt.n(o.total))}${kpi('Email opt-in', fmt.n(o.email), fmt.pct(o.total ? (o.email / o.total) * 100 : 0))}${kpi('SMS opt-in', fmt.n(o.sms))}${kpi('WhatsApp opt-in', fmt.n(o.whatsapp))}${kpi('Ad-audience opt-in', fmt.n(o.ads))}${kpi('Cart recovery orders', fmt.n(d.cart_recovery.orders), fmt.money(d.cart_recovery.revenue))}</div>
      <div class="grid g2">${card('Messages by automation (selected period)', table([{ k: 'kind', label: 'Automation', f: fmt.seg }, { k: 'channel', label: 'Channel' }, { k: 'status', label: 'Status' }, { k: 'n', label: 'Messages', r: 1 }], d.by_kind, { empty: 'No messages yet.' }))}
      ${card('Automation rules', `<div class="form-grid" id="ar"><label>Abandoned-cart reminders<select id="a1"><option value="1">On</option><option value="0">Off</option></select></label><label>Reminder delays (hours after last activity)<input id="a2" value="${a.abandoned_cart.delays_hours.join(', ')}"></label><label>Welcome email<select id="a3"><option value="1">On</option><option value="0">Off</option></select></label><label>Back-in-stock alerts<select id="a4"><option value="1">On</option><option value="0">Off</option></select></label><label>Retention campaign<select id="a5"><option value="1">On</option><option value="0">Off</option></select></label><label>Retention after (days since last order)<input type="number" id="a6" value="${a.retention.after_days}"></label><label>Frequency cap (hours between marketing messages)<input type="number" id="a7" value="${a.frequency_cap_hours}"></label><label>Send window (hours, local)<input id="a8" value="${a.send_window.start}-${a.send_window.end}"></label></div>${allowed('settings.manage') ? '<button class="btn primary" id="asave" style="margin-top:10px">Save rules</button> <span id="amsg"></span>' : '<p class="muted">Ask an admin to change rules.</p>'}`)}</div>`;
    $('#a1').value = a.abandoned_cart.enabled ? 1 : 0; $('#a3').value = a.welcome.enabled ? 1 : 0; $('#a4').value = a.back_in_stock.enabled ? 1 : 0; $('#a5').value = a.retention.enabled ? 1 : 0;
    const sv = $('#asave'); if (sv) sv.onclick = async () => { const [s, e] = $('#a8').value.split('-').map(Number); try { await api('/settings/automation', { method: 'PUT', body: { abandoned_cart: { enabled: $('#a1').value === '1', delays_hours: $('#a2').value.split(',').map((x) => +x.trim()).filter((x) => x > 0) }, welcome: { enabled: $('#a3').value === '1' }, back_in_stock: { enabled: $('#a4').value === '1' }, retention: { enabled: $('#a5').value === '1', after_days: +$('#a6').value }, frequency_cap_hours: +$('#a7').value, send_window: { start: s, end: e } } }); $('#amsg').innerHTML = '<span class="ok">Saved</span>'; } catch (er) { $('#amsg').innerHTML = `<span class="err">${esc(er.message)}</span>`; } };
  } else if (st.tab === 'campaigns') {
    const [list, segs] = [await api('/marketing/campaigns'), (await api('/segments')).segments];
    mb.innerHTML = `${allowed('campaigns.manage') ? card('New campaign', `<div class="form-grid"><label>Name<input id="cn"></label><label>Channel<select id="cch"><option>email</option><option>sms</option><option>whatsapp</option></select></label><label>Segment<select id="cseg">${segs.map((s) => `<option value="${s.key}" ${s.key === st.segment ? 'selected' : ''}>${esc(s.label)} (${s.identified_customers} customers)</option>`).join('')}</select></label><label>Subject (email)<input id="csub"></label></div><label style="display:block;margin-top:10px;font-weight:600;font-size:12px">Message — variables: {{first_name}} {{recommendations}} {{shop_url}} {{shop_name}}<textarea id="cbody">Hi {{first_name}},\n\nWe picked a few fragrances for you:\n{{recommendations}}\n</textarea></label><p class="muted">Only identified customers who opted in to the chosen channel will receive it. Anonymous visitors are never contacted. An unsubscribe / opt-out line is added automatically.</p><button class="btn primary" id="cadd">Save draft & check audience</button> <span id="cmsg"></span>`) : ''}
      <div style="height:14px"></div>${card('Campaigns', table([{ k: 'name', label: 'Name' }, { k: 'channel', label: 'Channel' }, { label: 'Segment', html: (c) => esc(SEGLABEL[c.segment] || c.segment) }, { k: 'status', label: 'Status' }, { k: 'recipients', label: 'Queued', r: 1 }, { k: 'delivered', label: 'Delivered', r: 1 }, { k: 'created_at', label: 'Created', f: fmt.dt }, { label: '', html: (c) => (c.status === 'draft' && allowed('campaigns.manage') ? `<button class="btn sm primary" data-send="${c.id}">Send</button>` : '') }], list, { empty: 'No campaigns yet.' }))}`;
    const add = $('#cadd'); if (add) add.onclick = async () => { try { const x = await api('/marketing/campaigns', { method: 'POST', body: { name: $('#cn').value, channel: $('#cch').value, segment: $('#cseg').value, subject: $('#csub').value, body: $('#cbody').value } }); $('#cmsg').innerHTML = `<span class="ok">Draft saved: ${x.reachable_with_consent} of ${x.segment_customers} customers in the segment are reachable with consent (${x.anonymous_excluded} anonymous visitors excluded).</span>`; setTimeout(() => PAGES.marketing.render(el, []), 1800); } catch (er) { $('#cmsg').innerHTML = `<span class="err">${esc(er.message)}</span>`; } };
    $$('[data-send]').forEach((b) => (b.onclick = async () => { if (!confirm('Queue this campaign for everyone in the segment who has opted in to this channel?')) return; try { const x = await api(`/marketing/campaigns/${b.dataset.send}/send`, { method: 'POST', body: { confirm: true } }); alert(`Queued ${x.queued} message(s). Skipped ${x.skipped_no_consent_or_suppressed} (no consent / suppressed). ${x.anonymous_visitors_excluded} anonymous visitors excluded.`); PAGES.marketing.render(el, []); } catch (er) { alert(er.message); } }));
  } else if (st.tab === 'templates') {
    const t = await api('/marketing/templates'); st.tpl = st.tpl || t[0].key; const cur = t.find((x) => x.key === st.tpl);
    mb.innerHTML = card('Message templates', `<div class="toolbar"><select id="tk">${t.map((x) => `<option ${x.key === st.tpl ? 'selected' : ''}>${esc(x.key)}</option>`).join('')}</select><small>Variables: {{first_name}} {{items}} {{items_short}} {{recover_url}} {{recommendations}} {{product_name}} {{product_url}} {{shop_name}} {{shop_url}}</small></div><label style="font-weight:600;font-size:12px">Subject<input id="ts" style="width:100%" value="${esc(cur.subject)}"></label><label style="display:block;margin-top:8px;font-weight:600;font-size:12px">Body<textarea id="tb" style="min-height:220px">${esc(cur.body)}</textarea></label>${allowed('campaigns.manage') ? '<button class="btn primary" id="tsv" style="margin-top:8px">Save template</button> <span id="tm"></span>' : ''}`);
    $('#tk').onchange = (e) => { st.tpl = e.target.value; PAGES.marketing.render(el, []); };
    const sv = $('#tsv'); if (sv) sv.onclick = async () => { await api('/marketing/templates/' + st.tpl, { method: 'PUT', body: { subject: $('#ts').value, body: $('#tb').value } }); $('#tm').innerHTML = '<span class="ok">Saved</span>'; };
  } else if (st.tab === 'outbox') {
    const d = await api('/marketing/outbox?limit=100' + (st.os ? '&status=' + st.os : ''));
    mb.innerHTML = `<div class="toolbar"><select id="os"><option value="">All statuses</option>${['queued', 'sent', 'dry_run', 'failed', 'skipped', 'cancelled'].map((s) => `<option ${st.os === s ? 'selected' : ''}>${s}</option>`).join('')}</select><span class="muted">${fmt.n(d.total)} messages</span></div>` + table([{ k: 'ts', label: 'Queued', f: fmt.dt }, { k: 'customer_id', label: 'Customer' }, { k: 'kind', label: 'Automation', f: fmt.seg }, { k: 'channel', label: 'Channel' }, { k: 'subject', label: 'Subject' }, { label: 'Status', html: (m) => pill(m.status, m.status === 'sent' ? 'g' : m.status === 'failed' ? 'r' : m.status === 'dry_run' ? 'y' : '') }, { k: 'error', label: 'Note' }], d.rows, { onRow: (m) => openDrawer(`<h2>${esc(m.subject || m.kind)}</h2><p>${esc(m.channel)} · ${esc(m.status)} · ${esc(m.customer_id || '')}</p><pre style="white-space:pre-wrap;background:#F9F4EC;padding:12px;border-radius:8px">${esc(m.body)}</pre>`), empty: 'Outbox is empty.' });
    $('#os').onchange = (e) => { st.os = e.target.value; PAGES.marketing.render(el, []); };
  } else {
    const d = await api('/marketing/audiences');
    mb.innerHTML = `<div class="note">${esc(d.note)}</div>` + table([{ k: 'label', label: 'Segment' }, { k: 'total', label: 'Members', r: 1 }, { k: 'eligible', label: 'Eligible (ad consent)', r: 1 }, { label: 'Download hashed list', html: (s) => (allowed('export.pii') ? d.platforms.map((p) => `<a class="btn sm" href="/api/admin/marketing/audiences/${p}/${s.key}" download>${p}</a>`).join(' ') : '<span class="muted">no permission</span>') }], d.segments);
  }
}) };

// ================= Integrations =================
PAGES.integrations = { title: 'Integrations', async render(el) {
  const [cfg, st, q] = await Promise.all([api('/settings'), api('/integrations/status'), api('/integrations/queue')]), i = cfg.integrations;
  const F = (k, l, ph = '', type = 'text') => `<label>${l}<input data-k="${k}" type="${type}" value="${esc(i[k])}" placeholder="${esc(ph)}" autocomplete="off"></label>`;
  el.innerHTML = `<div class="note"><b>De-duplication:</b> every event carries one <code>event_id</code>. The backend records the event and queues the server-side copy (Meta CAPI, TikTok Events API, GA4 Measurement Protocol) with that id; the browser pixel is given the same id, so the platforms merge the two. The queue is unique per platform + event id, so retries can never double-send. Browser pixels load only after the matching consent; Meta/TikTok server events need the visitor's marketing consent; GA4 server events need analytics consent. Secrets are encrypted at rest and never sent back to the browser.</div>
  <div class="grid g2">${card('Google', `<div class="form-grid">${F('gtm_id', 'Google Tag Manager ID', 'GTM-XXXXXXX')}${F('ga4_id', 'GA4 Measurement ID', 'G-XXXXXXXXXX')}<label>Load GA4 directly even when GTM is set<select data-k="ga4_load_directly" data-bool><option value="0">No (GA4 lives in GTM)</option><option value="1">Yes</option></select></label>${F('ga4_api_secret', 'GA4 Measurement Protocol API secret', '', 'password')}${F('google_ads_id', 'Google Ads conversion ID', 'AW-123456789')}${F('google_ads_purchase_label', 'Purchase conversion label')}<label>Enhanced conversions (hashed email)<select data-k="google_ads_enhanced" data-bool><option value="1">On</option><option value="0">Off</option></select></label></div>`)}
  ${card('Meta, TikTok, Clarity', `<div class="form-grid">${F('meta_pixel_id', 'Meta Pixel ID', '1234567890')}${F('meta_capi_token', 'Meta Conversions API access token', '', 'password')}${F('meta_test_code', 'Meta test_event_code (testing only)', 'TEST12345')}${F('tiktok_pixel_id', 'TikTok Pixel ID')}${F('tiktok_token', 'TikTok Events API access token', '', 'password')}${F('tiktok_test_code', 'TikTok test_event_code')}${F('clarity_id', 'Microsoft Clarity project ID')}</div>`)}</div>
  <button class="btn primary" id="isave">Save integrations</button> <span id="imsg"></span>
  <div class="grid g2" style="margin-top:18px">${card('Status', `${table([{ label: 'Platform', k: 'p' }, { label: 'Configured', html: (x) => (x.c ? pill('yes', 'g') : pill('no')) }, { label: 'Queue', html: (x) => esc(x.q) }, { label: '', html: (x) => (x.t ? `<button class="btn sm" data-test="${x.t}">Send test event</button>` : '') }], [{ p: 'Meta Conversions API', c: st.meta.configured, q: JSON.stringify(st.meta.counts), t: 'meta' }, { p: 'TikTok Events API', c: st.tiktok.configured, q: JSON.stringify(st.tiktok.counts), t: 'tiktok' }, { p: 'GA4 Measurement Protocol', c: st.ga4.configured, q: JSON.stringify(st.ga4.counts), t: 'ga4' }, { p: 'Browser: GTM / GA4 / Ads', c: st.client.gtm || st.client.ga4 || st.client.google_ads, q: '' }, { p: 'Browser: Meta Pixel / TikTok Pixel', c: st.client.meta_pixel || st.client.tiktok_pixel, q: '' }, { p: 'Microsoft Clarity (needs recording consent)', c: st.client.clarity, q: '' }, { p: 'First-party event tracking', c: true, q: 'always on (consent-gated)' }])}<p id="tmsg"></p><button class="btn" id="iflush">Process queue now</button>`)}
  ${card('Recent server-side events', table([{ k: 'created_at', label: 'Queued', f: fmt.dt }, { k: 'platform', label: 'Platform' }, { k: 'event_name', label: 'Event' }, { label: 'Status', html: (x) => pill(x.status, x.status === 'sent' ? 'g' : x.status === 'failed' ? 'r' : 'y') }, { k: 'attempts', label: 'Tries', r: 1 }, { k: 'last_error', label: 'Error' }], q, { empty: 'No server-side events yet. They are queued when a platform is configured and a visitor has given the matching consent.' }))}</div>`;
  $$('select[data-bool]').forEach((s) => (s.value = i[s.dataset.k] ? '1' : '0'));
  $('#isave').onclick = async () => { const body = {}; $$('[data-k]').forEach((x) => (body[x.dataset.k] = x.hasAttribute('data-bool') ? x.value === '1' : x.value.trim())); try { await api('/settings/integrations', { method: 'PUT', body }); $('#imsg').innerHTML = '<span class="ok">Saved. The storefront picks this up within a minute.</span>'; } catch (e) { $('#imsg').innerHTML = `<span class="err">${esc(e.message)}</span>`; } };
  $$('[data-test]').forEach((b) => (b.onclick = async () => { b.disabled = true; try { const x = await api('/integrations/test/' + b.dataset.test, { method: 'POST' }); $('#tmsg').innerHTML = `<span class="${x.ok ? 'ok' : 'err'}">${esc(b.dataset.test)}: HTTP ${x.status} ${esc(x.response)}</span>`; } catch (e) { $('#tmsg').innerHTML = `<span class="err">${esc(e.message)}</span>`; } b.disabled = false; }));
  $('#iflush').onclick = async () => { const x = await api('/integrations/flush', { method: 'POST' }); alert(`Processed ${x.processed} queued event(s).`); PAGES.integrations.render(el); };
} };

// ================= Generic settings editor =================
function editor(obj, path = []) {
  return Object.entries(obj).map(([k, v]) => {
    const p = [...path, k], id = 'f:' + p.join('.');
    if (v && typeof v === 'object' && !Array.isArray(v)) return `<fieldset style="border:1px solid var(--line);border-radius:8px;margin:10px 0;padding:10px"><legend>${esc(k.replace(/_/g, ' '))}</legend><div class="form-grid">${editor(v, p)}</div></fieldset>`;
    const t = Array.isArray(v) ? (typeof v[0] === 'number' ? 'nums' : 'strs') : typeof v;
    return `<label>${esc(k.replace(/_/g, ' '))}${t === 'boolean' ? `<select data-p="${id}" data-t="bool"><option value="1" ${v ? 'selected' : ''}>On</option><option value="0" ${v ? '' : 'selected'}>Off</option></select>` : `<input data-p="${id}" data-t="${t}" ${t === 'number' ? 'type="number" step="any"' : ''} value="${esc(Array.isArray(v) ? v.join(', ') : v)}">`}</label>`;
  }).join('');
}
function collect(root, section) {
  const out = {};
  $$(`[data-p^="f:"]`, root).forEach((el) => {
    const path = el.dataset.p.slice(2).split('.'); let o = out; path.slice(0, -1).forEach((k) => (o = o[k] = o[k] || {}));
    const t = el.dataset.t, v = el.value; o[path[path.length - 1]] = t === 'bool' ? v === '1' : t === 'number' ? +v : t === 'nums' ? v.split(',').map((x) => +x.trim()).filter((x) => !Number.isNaN(x)) : t === 'strs' ? v.split(',').map((x) => x.trim()).filter(Boolean) : v;
  });
  return out;
}
PAGES.settings = { title: 'Settings', async render(el) {
  const cfg = await api('/settings'), secs = [['scoring', 'Interest scoring'], ['segments', 'Segment thresholds'], ['tracking', 'Tracking & recording'], ['consent', 'Consent banner text'], ['automation', 'Automation'], ['currency', 'Currency'], ['timezone', 'Time zone'], ['customer_sms', 'Customer SMS']];
  const st = App.state.set || (App.state.set = 'scoring');
  el.innerHTML = `<div class="tabs">${secs.map(([k, l]) => `<button data-s="${k}" class="${k === st ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div class="note">${st === 'scoring' ? 'Interest score = Σ event weight, decayed with the half-life below. Weights add to a visitor/customer score and to their fragrance family / note / category affinities.' : st === 'consent' ? 'Changing the policy version re-prompts every visitor for consent.' : 'Changes apply immediately.'}</div>
    <div class="card" id="ed">${editor(typeof cfg[st] === 'object' ? cfg[st] : { [st]: cfg[st] }, [])}</div><p><button class="btn primary" id="ssv">Save</button> <span id="sm"></span></p>`;
  $$('[data-s]').forEach((b) => (b.onclick = () => { App.state.set = b.dataset.s; save(); PAGES.settings.render(el); }));
  $('#ssv').onclick = async () => { let body = collect($('#ed'), st); if (typeof cfg[st] !== 'object') body = body[st]; try { await api('/settings/' + st, { method: 'PUT', body: typeof body === 'object' ? body : { v: body } }); $('#sm').innerHTML = '<span class="ok">Saved</span>'; } catch (e) { $('#sm').innerHTML = `<span class="err">${esc(e.message)}</span>`; } };
} };

// ================= Privacy & data =================
PAGES.privacy = { title: 'Privacy & Data', async render(el) {
  const d = await api('/privacy/overview'), ret = { retention: d.retention }, canSet = allowed('settings.manage');
  const b = d.banner, v = d.visitors_with_consent;
  el.innerHTML = `<div class="kpis">${kpi('Cookie decisions', fmt.n(b.decisions))}${kpi('Accept analytics', fmt.pct(b.accept_analytics))}${kpi('Accept recordings', fmt.pct(b.accept_recording))}${kpi('Accept marketing', fmt.pct(b.accept_marketing))}${kpi('Accept personalisation', fmt.pct(b.accept_personalisation))}${kpi('GPC signals honoured', fmt.n(b.gpc_signals))}</div>
  <div class="grid g2">${card('Data retention', `<div class="form-grid" id="rt">${editor(ret.retention, [])}</div><p style="margin-top:10px">${canSet ? '<button class="btn primary" id="rsv">Save retention</button> ' : ''}<button class="btn" id="rpg">Purge expired data now</button> <span id="rm"></span></p><p class="muted">Last purge: ${d.last_purge ? fmt.ago(d.last_purge.last_run) : 'never'}. A purge runs automatically every 24 hours.</p><h3>Stored right now</h3>${Object.entries(d.storage).map(([k, n]) => pill(`${k}: ${fmt.n(n)}`, 'b')).join('')}`)}
  ${card('Customer data requests (access / erasure)', `<div class="form-grid"><label>Customer ID or email<input id="dq" placeholder="CUS-000012 or name@example.com"></label><label>&nbsp;<span><button class="btn" id="dex">Export data (JSON)</button> <button class="btn danger" id="ddl">Erase customer</button></span></label></div><p class="muted">Erasure removes personal data, preferences, wishlist, messages and all linked browsing history. Orders are kept in anonymised form for accounting. Customers can also do both themselves from their account page. Target response time: ${ret.retention.dsr_sla_days} days.</p><div id="dm"></div>${table([{ k: 'ts', label: 'When', f: fmt.dt }, { k: 'type', label: 'Type' }, { k: 'customer_id', label: 'Customer' }, { k: 'status', label: 'Status' }, { k: 'handled_by', label: 'Handled by' }], d.dsr, { empty: 'No requests yet.' })}`)}</div>
  ${card('How personal data is protected', `<p>${esc(d.encryption)}</p><p class="muted">Visitors with analytics consent on record: ${fmt.n(v.analytics)} of ${fmt.n(v.total)} · recording ${fmt.n(v.recording)} · marketing ${fmt.n(v.marketing)} · personalisation ${fmt.n(v.personalisation)}. Passwords, OTPs and card details are never collected or recorded; recordings mask every input.</p>`)}
  <div id="au"></div>`;
  const rsv = $('#rsv'); if (rsv) rsv.onclick = async () => { try { await api('/settings/retention', { method: 'PUT', body: collect($('#rt'), 'retention') }); $('#rm').innerHTML = '<span class="ok">Saved</span>'; } catch (e) { $('#rm').innerHTML = `<span class="err">${esc(e.message)}</span>`; } };
  $('#rpg').onclick = async () => { const x = await api('/privacy/purge', { method: 'POST' }); $('#rm').innerHTML = `<span class="ok">Purged: ${esc(JSON.stringify(x))}</span>`; };
  const dsr = async (type) => { const q = $('#dq').value.trim(); if (!q) return; const body = { type, ...(q.includes('@') ? { email: q } : { customer_id: q }), confirm: type === 'delete' ? confirm('Permanently erase this customer and their linked browsing history?') : undefined }; if (type === 'delete' && !body.confirm) return; try { const r = await fetch('/api/admin/privacy/dsr', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json', 'x-admin-csrf': '1' }, body: JSON.stringify(body) }); if (!r.ok) throw new Error((await r.json()).error); if (type === 'export') { const a = document.createElement('a'); a.href = URL.createObjectURL(await r.blob()); a.download = 'customer-export.json'; a.click(); $('#dm').innerHTML = '<span class="ok">Export downloaded.</span>'; } else { $('#dm').innerHTML = '<span class="ok">Customer erased.</span>'; setTimeout(() => PAGES.privacy.render(el), 1200); } } catch (e) { $('#dm').innerHTML = `<span class="err">${esc(e.message)}</span>`; } };
  $('#dex').onclick = () => dsr('export'); $('#ddl').onclick = () => dsr('delete');
  const au = await api('/audit?limit=50'); $('#au').innerHTML = card('Audit log (sensitive access, exports, setting changes)', table([{ k: 'ts', label: 'When', f: fmt.dt }, { k: 'user_email', label: 'User' }, { k: 'action', label: 'Action' }, { k: 'target', label: 'Target' }, { k: 'detail', label: 'Detail' }], au));
} };

// ================= Users =================
PAGES.users = { title: 'Users & Roles', async render(el) {
  const d = await api('/users');
  el.innerHTML = `<div class="note"><b>owner</b>: everything · <b>admin</b>: all analytics, customers, recordings, settings, privacy · <b>marketing</b>: analytics, customer profiles, campaigns, exports · <b>analyst</b>: aggregate analytics only, personal data masked · <b>support</b>: customer profiles, recordings, privacy requests.</div>
  ${card('Team', table([{ k: 'email', label: 'Email' }, { k: 'name', label: 'Name' }, { label: 'Phone (for codes)', html: (u) => `${esc(u.phone || 'not set')} <button class="btn sm" data-ph="${u.id}">${u.phone ? 'Change' : 'Set'}</button>` }, { label: 'Role', html: (u) => `<select data-role="${u.id}">${d.roles.map((r) => `<option ${r === u.role ? 'selected' : ''}>${r}</option>`).join('')}</select>` }, { k: 'last_login', label: 'Last login', f: fmt.ago }, { label: 'Active', html: (u) => `<input type="checkbox" data-act="${u.id}" ${u.active ? 'checked' : ''}>` }, { label: '', html: (u) => `<button class="btn sm" data-pw="${u.id}">Reset password</button>` }], d.users))}
  <div style="height:14px"></div>${card('Add a team member', `<div class="form-grid"><label>Email<input id="ue" type="email"></label><label>Name<input id="un"></label><label>Role<select id="ur">${d.roles.map((r) => `<option>${r}</option>`).join('')}</select></label><label>Phone for password codes (with country code)<input id="uph" type="tel" placeholder="+94771234567"></label><label>Temporary password (12+ chars)<input id="up" type="password" autocomplete="new-password"></label></div><p><button class="btn primary" id="uadd">Add user</button> <span id="um"></span></p>`)}`;
  const patch = (id, body) => api('/users/' + id, { method: 'PATCH', body }).catch((e) => alert(e.message));
  $$('[data-role]').forEach((s) => (s.onchange = () => patch(s.dataset.role, { role: s.value }))); $$('[data-act]').forEach((c) => (c.onchange = () => patch(c.dataset.act, { active: c.checked })));
  $$('[data-ph]').forEach((b) => (b.onclick = async () => { const p = prompt('Phone number with country code, e.g. +94771234567. Leave empty to remove. Password codes are sent here.'); if (p !== null) { await patch(b.dataset.ph, { phone: p }); PAGES.users.render(el); } }));
  $$('[data-pw]').forEach((b) => (b.onclick = async () => { const p = prompt('New password (12+ characters). The user is signed out everywhere.'); if (p) { await patch(b.dataset.pw, { password: p }); alert('Password changed.'); } }));
  $('#uadd').onclick = async () => { try { await api('/users', { method: 'POST', body: { email: $('#ue').value, name: $('#un').value, role: $('#ur').value, phone: $('#uph').value, password: $('#up').value } }); PAGES.users.render(el); } catch (e) { $('#um').innerHTML = `<span class="err">${esc(e.message)}</span>`; } };
} };

for (const [k, t] of Object.entries({ recordings: 'Session Recordings', carts: 'Abandoned Carts', products: 'Products & Stock', customers: 'Customer Profiles', segments: 'Customer Segments', marketing: 'Marketing Automation', integrations: 'Integrations', settings: 'Settings', privacy: 'Privacy & Data', users: 'Users & Roles' })) PAGES[k].title = t;
