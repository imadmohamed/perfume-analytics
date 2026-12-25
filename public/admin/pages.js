'use strict';
// Analytics pages. Every figure shown here is fetched from the backend, which computes it from stored events.
function dated(fn) {
  return async (el, args) => {
    $('#filters').innerHTML = dateControls();
    const run = async () => { killCharts(); el.innerHTML = '<p class="muted">Loading…</p>'; try { await fn(el, args, range(), run); } catch (e) { if (e.message !== 'Signed out') el.innerHTML = `<div class="empty err">${esc(e.message)}</div>`; } };
    bindDateControls(run); await run();
  };
}
const noData = () => `<div class="note"><b>No data collected in this period.</b> Figures appear here as visitors accept analytics cookies and browse the storefront. Try a wider date range.</div>`;

// ================= 1. Overview =================
PAGES.overview = { title: 'Overview', render: dated(async (el, _a, r) => {
  const d = await api('/overview?' + qs(r)), k = d.kpis;
  el.innerHTML = (d.has_data ? '' : noData()) + `<div class="kpis">
    ${kpi('Visitors', fmt.n(k.visitors), `${fmt.n(k.new_visitors)} new`)}${kpi('Sessions', fmt.n(k.sessions), `${fmt.n(k.returning_sessions)} from returning visitors`)}${kpi('Page views', fmt.n(k.pageviews), `${fmt.n(k.clicks)} clicks`)}
    ${kpi('Avg. session', fmt.dur(k.avg_session_s), `${fmt.dur(k.avg_active_s)} active`)}${kpi('Engagement rate', fmt.pct(k.engagement_rate), `bounce ${fmt.pct(k.bounce_rate)}`)}${kpi('Orders', fmt.n(k.orders), `${fmt.n(k.buyers)} buyers`)}
    ${kpi('Revenue', fmt.money(k.revenue), `AOV ${fmt.money(k.aov)}`)}${kpi('Conversion rate', fmt.pct(k.conversion_rate), 'sessions with a purchase')}${kpi('Abandoned carts', fmt.n(k.abandoned_carts), '<a href="#/carts">view</a>')}${kpi('Live now', fmt.n(d.live_now), '<a href="#/live">open live view</a>')}</div>
    <div class="grid g2">${card('Traffic', '<canvas id="c1"></canvas>')}${card('Orders & revenue', '<canvas id="c2"></canvas>')}</div>
    <div class="grid g3">${card('Channels', hbar(d.channels))}${card('Devices', hbar(d.devices))}${card('Countries', hbar(d.countries))}</div>
    <div class="grid g2">${card('Top pages', table([{ k: 'path', label: 'Page' }, { k: 'views', label: 'Views', r: 1 }, { k: 'visitors', label: 'Visitors', r: 1 }, { k: 'avg_time_s', label: 'Avg time (s)', r: 1 }, { k: 'avg_scroll', label: 'Avg scroll %', r: 1 }], d.top_pages))}
    ${card('Cities & browsers', `<h3>Top cities</h3>${hbar(d.cities.filter((c) => c.name !== 'Unknown'))}<h3 style="margin-top:14px">Browsers</h3>${hbar(d.browsers)}`)}</div>
    <div class="grid g2">${card('Entry pages', table([{ k: 'path', label: 'Page' }, { k: 'sessions', label: 'Sessions', r: 1 }], d.entry_pages))}${card('Exit pages', table([{ k: 'path', label: 'Page' }, { k: 'sessions', label: 'Sessions', r: 1 }], d.exit_pages))}</div>`;
  const L = d.series.map((x) => x.d);
  chart('c1', { type: 'line', data: { labels: L, datasets: [{ label: 'Sessions', data: d.series.map((x) => x.sessions), borderColor: COLORS[0], backgroundColor: COLORS[0] + '22', fill: true, tension: .25 }, { label: 'Visitors', data: d.series.map((x) => x.visitors), borderColor: COLORS[1], tension: .25 }, { label: 'Page views', data: d.series.map((x) => x.pageviews), borderColor: COLORS[2], tension: .25, borderDash: [4, 3] }] } });
  chart('c2', { type: 'bar', data: { labels: L, datasets: [{ label: 'Revenue', data: d.series.map((x) => x.revenue), backgroundColor: COLORS[0], yAxisID: 'y' }, { type: 'line', label: 'Orders', data: d.series.map((x) => x.orders), borderColor: COLORS[1], yAxisID: 'y1' }] }, options: { scales: { y: { beginAtZero: true }, y1: { beginAtZero: true, position: 'right', grid: { drawOnChartArea: false }, ticks: { precision: 0 } } } } });
}) };

// ================= 2. Live visitors =================
PAGES.live = { title: 'Live Visitors', async render(el) {
  el.innerHTML = `<div class="kpis" id="lk"></div><div class="grid g2">${card('Activity, last 30 minutes (events per minute)', '<canvas id="lc"></canvas>')}${card('Where they are now', '<div id="lp"></div><h3 style="margin-top:12px">Device · Country · Channel</h3><div id="lm"></div>')}</div>
    <div class="grid" style="grid-template-columns:2fr 1fr">${card('Active sessions', '<div id="ls"></div>')}${card('Real-time activity', '<div id="lf" style="max-height:520px;overflow:auto"></div>')}</div>`;
  let ch = null;
  const draw = (d) => {
    $('#lk').innerHTML = kpi('Active visitors', fmt.n(d.active), `last ${d.window_min} min`, true) + kpi('With items in bag', fmt.n(d.with_cart)) + kpi('In checkout', fmt.n(d.in_checkout));
    $('#lp').innerHTML = d.pages.slice(0, 8).map((p) => `<div class="bar" style="margin:4px 0"><i style="width:${(p.n / d.pages[0].n) * 100}%"></i><span>${esc(p.path)} · ${p.n}</span></div>`).join('') || '<span class="muted">Nobody online right now.</span>';
    $('#lm').innerHTML = [...d.devices, ...d.countries, ...d.channels].map((x) => pill(`${x.name} ${x.n}`, 'b')).join('');
    $('#ls').innerHTML = table([{ label: 'Visitor', html: (s) => `<code>${esc(s.visitor)}</code> ${s.returning ? pill('returning', 'b') : pill('new', 'g')}${s.customer ? pill(s.customer.id + ' ' + s.customer.name, 'y') : ''}` }, { k: 'page', label: 'Current page' }, { label: 'Location', html: (s) => esc([s.city, s.country].filter(Boolean).join(', ') || '–') }, { label: 'Device', html: (s) => esc(`${s.device} · ${s.browser}`) }, { label: 'Source', html: (s) => esc(`${s.channel}${s.campaign ? ' · ' + s.campaign : ''}`) }, { k: 'active_s', label: 'Active', r: 1, f: fmt.dur }, { k: 'pageviews', label: 'Pages', r: 1 }, { label: 'Bag', r: 1, html: (s) => (s.cart_items ? fmt.money(s.cart_value) : '–') }, { k: 'last_activity', label: 'Last seen', f: fmt.ago }], d.sessions, { onRow: (s) => PAGES.activity.openSession(s.session_id), empty: 'No active visitors in the last few minutes.' });
    $('#lf').innerHTML = d.feed.map((e) => `<div style="padding:6px 0;border-bottom:1px solid #eee"><small>${fmt.ago(e.ts)}</small> <code>${esc(e.visitor)}</code> ${pill(e.name.replace(/_/g, ' '), e.name === 'purchase' ? 'g' : e.name.includes('cart') || e.name === 'begin_checkout' ? 'y' : '')}<div>${esc(e.product || e.path || '')}</div></div>`).join('') || '<span class="muted">No recent events.</span>';
    const labels = d.activity.map((a) => new Date(a.minute * 60000).toLocaleTimeString('en-GB', { timeZone: App.cfg.timezone, hour: '2-digit', minute: '2-digit' }));
    if (!ch) ch = chart('lc', { type: 'bar', data: { labels, datasets: [{ label: 'Events', data: d.activity.map((a) => a.events), backgroundColor: COLORS[0] }] }, options: { animation: false, scales: { y: { beginAtZero: true, ticks: { precision: 0 } } } } });
    else { ch.data.labels = labels; ch.data.datasets[0].data = d.activity.map((a) => a.events); ch.update('none'); }
  };
  const es = new EventSource('/api/admin/live/stream');
  es.onmessage = (m) => { if (location.hash === '#/live') draw(JSON.parse(m.data)); };
  App.cleanups.push(() => es.close());
} };

// ================= 3. Visitor activity =================
PAGES.activity = {
  title: 'Visitor Activity',
  render: dated(async (el, _a, r) => {
    const f = App.state.act || (App.state.act = { page: 1 });
    el.innerHTML = `<div class="toolbar"><input id="aq" placeholder="Search visitor id, country, source, page, CUS-id or exact email" value="${esc(f.q || '')}" style="min-width:320px">
      <select id="ad"><option value="">All devices</option><option>desktop</option><option>mobile</option><option>tablet</option></select>
      <select id="ac"><option value="">All channels</option>${['Direct', 'Organic Search', 'Paid Search', 'Paid Social', 'Organic Social', 'Email', 'Referral', 'Influencer', 'Display', 'Affiliate', 'SMS', 'WhatsApp'].map((c) => `<option>${c}</option>`).join('')}</select>
      <select id="at"><option value="">New + returning</option><option value="new">New visitors</option><option value="returning">Returning</option></select>
      <label><input type="checkbox" id="acv"> converted only</label><span class="sp"></span><span id="acsv"></span></div><div id="at-body"></div>`;
    $('#ad').value = f.device || ''; $('#ac').value = f.channel || ''; $('#at').value = f.type || '';
    const load = async () => {
      f.q = $('#aq').value; f.device = $('#ad').value; f.channel = $('#ac').value; f.type = $('#at').value; f.converted = $('#acv').checked ? '1' : '';
      const p = { ...r, q: f.q, device: f.device, channel: f.channel, type: f.type, converted: f.converted, page: f.page, limit: 50 };
      const d = await api('/activity?' + qs(p));
      $('#acsv').innerHTML = csvLink('/activity', p);
      $('#at-body').innerHTML = `<p class="muted">${fmt.n(d.total)} sessions</p>` + table([
        { k: 'started_at', label: 'Started', f: fmt.dt }, { label: 'Visitor', html: (s) => `<code>${esc(s.visitor_id.slice(0, 8))}</code> ${s.visitor_type === 'new' ? pill('new', 'g') : pill('returning', 'b')}${s.customer_id ? pill(s.customer_id, 'y') : ''}` },
        { k: 'duration_s', label: 'Duration', r: 1, f: fmt.dur }, { k: 'active_s', label: 'Active', r: 1, f: fmt.dur }, { k: 'pageviews', label: 'Pages', r: 1 }, { k: 'clicks', label: 'Clicks', r: 1 },
        { k: 'entry_page', label: 'Entry' }, { k: 'exit_page', label: 'Exit' }, { label: 'Source', html: (s) => esc(`${s.channel} (${s.source}/${s.medium})${s.campaign ? ' · ' + s.campaign : ''}`) },
        { label: 'Device', html: (s) => esc(`${s.device} · ${s.browser}`) }, { label: 'Location', html: (s) => esc([s.city, s.country].filter(Boolean).join(', ') || '–') }, { label: 'Bought', html: (s) => (s.converted === 'yes' ? pill('yes', 'g') : '') },
      ], d.rows, { onRow: (s) => PAGES.activity.openSession(s.session_id) }) +
        `<div class="toolbar" style="margin-top:10px"><button class="btn" id="pp" ${f.page <= 1 ? 'disabled' : ''}>← Prev</button><span>Page ${d.page} of ${Math.max(1, Math.ceil(d.total / d.limit))}</span><button class="btn" id="pn" ${d.page * d.limit >= d.total ? 'disabled' : ''}>Next →</button></div>`;
      const pp = $('#pp'), pn = $('#pn'); if (pp) pp.onclick = () => { f.page--; load(); }; if (pn) pn.onclick = () => { f.page++; load(); };
    };
    ['aq'].forEach((i) => $('#' + i).addEventListener('keydown', (e) => { if (e.key === 'Enter') { f.page = 1; load(); } }));
    ['ad', 'ac', 'at', 'acv'].forEach((i) => $('#' + i).addEventListener('change', () => { f.page = 1; load(); }));
    await load();
  }),
  async openSession(id) {
    const d = await api('/activity/session/' + encodeURIComponent(id)), s = d.session;
    openDrawer(`<h2>Session ${esc(id.slice(0, 8))}</h2><p>${pill(s.visitor_type, s.visitor_type === 'new' ? 'g' : 'b')} ${s.customer_id ? pill(s.customer_id, 'y') : pill('anonymous')} ${esc(s.channel)} · ${esc(s.source)}/${esc(s.medium)}${s.campaign ? ' · ' + esc(s.campaign) : ''} · ${esc(s.device)} ${esc(s.browser)} · ${esc([s.city, s.country].filter(Boolean).join(', '))}</p>
      <div class="kpis">${kpi('Duration', fmt.dur(s.duration_s))}${kpi('Active time', fmt.dur(s.active_s))}${kpi('Pages', s.pageviews)}${kpi('Clicks', s.clicks)}</div>
      <p><small>Landing URL (attribution params only): ${esc(d.landing_url || '')}</small></p>${d.recording ? `<p><a class="btn primary" href="#/recordings/${esc(d.recording)}" onclick="$('#drawer').hidden=true">▶ Watch recording</a></p>` : ''}
      <h3>Pages</h3>${table([{ k: 'ts', label: 'Time', f: fmt.dt }, { k: 'path', label: 'Page' }, { k: 'active_ms', label: 'Time on page', r: 1, f: (v) => fmt.dur(v / 1000) }, { k: 'max_scroll', label: 'Scroll %', r: 1 }, { k: 'clicks', label: 'Clicks', r: 1 }], d.pageviews)}
      <h3 style="margin-top:14px">Events</h3>${table([{ k: 'ts', label: 'Time', f: fmt.dt }, { html: (e) => pill(e.name.replace(/_/g, ' ')) , label: 'Event' }, { html: (e) => esc(e.product || e.path || ''), label: 'Detail' }, { k: 'origin', label: 'Origin' }], d.events.filter((e) => e.name !== 'page_view'))}`);
  },
};

// ================= 4. Customer journey =================
const TL = { session: '#4B463F', page_view: '#B8B0A4', view_item: '#7A8060', view_item_list: '#B8B0A4', select_item: '#B8B0A4', search: '#A8703A', add_to_wishlist: '#9C3626', remove_from_wishlist: '#9C3626', add_to_cart: '#A8703A', remove_from_cart: '#A8703A', begin_checkout: '#A8703A', purchase: '#3F6B45', order: '#3F6B45', cart_abandoned: '#9C3626', checkout_abandoned: '#9C3626', message: '#8E877C', consent: '#6B6358', identify: '#23211C', sign_up: '#23211C', login: '#23211C', generate_lead: '#23211C' };
PAGES.journey = { title: 'Customer Journey', async render(el, args) {
  el.innerHTML = `<div class="toolbar"><input id="jq" placeholder="Customer ID (CUS-000012), exact email, phone, or visitor id" style="min-width:380px"><button class="btn primary" id="jgo">Show journey</button></div><div id="jb"></div>`;
  const go = async (q, visitor) => {
    const d = await api('/journey?' + qs(visitor ? { visitor } : { q })); const b = $('#jb');
    if (d.error) return (b.innerHTML = `<div class="empty">${esc(d.error)}</div>`);
    if (d.suggestions) {
      b.innerHTML = `<div class="grid g2">${card('Recently active customers', table([{ k: 'customer_id', label: 'Customer' }, { k: 'name', label: 'Name' }, { k: 'last_seen', label: 'Last seen', f: fmt.ago }], d.suggestions.customers, { onRow: (c) => go(c.customer_id), empty: 'No identified customers with linked browsing yet. Customers appear here once they register, enquire or check out with personalisation consent.' }))}
        ${card('Recent anonymous visitors', table([{ k: 'short', label: 'Visitor' }, { k: 'visits', label: 'Visits', r: 1 }, { k: 'pageviews', label: 'Pages', r: 1 }, { k: 'country', label: 'Country' }, { k: 'last_seen', label: 'Last seen', f: fmt.ago }], d.suggestions.visitors, { onRow: (v) => go(null, v.visitor_id), empty: 'No visitors yet.' }))}</div>`;
      return;
    }
    const s = d.subject, types = [...new Set(d.timeline.map((t) => t.type))];
    const hidden = new Set(['page_view', 'view_item_list', 'select_item']);
    b.innerHTML = `<div class="card" style="margin-bottom:14px"><h2>${s.type === 'customer' ? `${esc(s.customer_id)} · ${esc(s.name)}` : 'Anonymous visitor ' + esc(s.visitor_id.slice(0, 10))}</h2>
      <p>${s.type === 'customer' ? `${esc(s.email)} · ${s.devices} linked device(s)` : `${s.visits} visits · first seen ${fmt.date(s.first_seen)}${s.identified ? ' · identified as ' + esc(s.identified) : ' · not identified'}`}</p><p>${segPills(s.segments)}</p></div>
      <div class="toolbar" id="jf">${types.map((t) => `<label><input type="checkbox" data-t="${t}" ${hidden.has(t) ? '' : 'checked'}> ${esc(t.replace(/_/g, ' '))}</label>`).join('')}</div><div class="card"><div class="tl" id="jt"></div></div>`;
    const paint = () => { const on = new Set($$('#jf input:checked').map((i) => i.dataset.t)); $('#jt').innerHTML = d.timeline.filter((t) => on.has(t.type)).reverse().map((t) => `<div class="it" style="--c:${TL[t.type] || '#9aa'}"><div class="t">${fmt.dt(t.ts)}</div><b>${esc(t.title)}</b> <span class="d">${esc(t.detail || '')}</span></div>`).join('') || '<span class="muted">Nothing to show.</span>'; };
    $$('#jf input').forEach((i) => (i.onchange = paint)); paint();
  };
  $('#jgo').onclick = () => go($('#jq').value); $('#jq').onkeydown = (e) => { if (e.key === 'Enter') go($('#jq').value); };
  go(args[0] || '');
} };

// ================= 5. Conversion funnel =================
PAGES.funnel = { title: 'Conversion Funnel', render: dated(async (el, _a, r) => {
  const f = App.state.fun || (App.state.fun = {});
  el.innerHTML = `<div class="toolbar"><select id="fd"><option value="">All devices</option><option>desktop</option><option>mobile</option><option>tablet</option></select><select id="fc"><option value="">All channels</option>${['Direct', 'Organic Search', 'Paid Search', 'Paid Social', 'Organic Social', 'Email', 'Referral', 'Influencer'].map((c) => `<option>${c}</option>`).join('')}</select></div><div id="fb"></div>`;
  $('#fd').value = f.device || ''; $('#fc').value = f.channel || '';
  const load = async () => {
    f.device = $('#fd').value; f.channel = $('#fc').value;
    const d = await api('/funnel?' + qs({ ...r, ...f })), top = d.stages[0].sessions || 1;
    $('#fb').innerHTML = `<div class="kpis">${kpi('Cart abandonment', fmt.pct(d.cart_abandonment_rate), `${fmt.n(d.carts_created)} carts created`)}${kpi('Checkout abandonment', fmt.pct(d.checkout_abandonment_rate), `${fmt.n(d.checkouts_started)} checkouts started`)}${kpi('Session → purchase', fmt.pct(d.stages[4].pct_of_sessions))}</div>
      <div class="card funnel">${d.stages.map((s) => `<div class="row"><div><b>${esc(s.stage)}</b></div><div><div class="f" style="width:${Math.max(0.5, (s.sessions / top) * 100)}%">${fmt.n(s.sessions)}</div></div><div><b>${fmt.pct(s.pct_of_sessions)}</b> of sessions<br><small>${s.stage === 'Sessions' ? '' : `${fmt.pct(s.step_conversion)} of previous step · ${fmt.n(s.dropped)} dropped`}</small></div></div>`).join('')}</div>
      <div class="grid g2" style="margin-top:16px">${card('By channel', table([{ k: 'channel', label: 'Channel' }, { k: 'sessions', label: 'Sessions', r: 1 }, { k: 'cart', label: 'Added to cart', r: 1 }, { k: 'checkout', label: 'Checkout', r: 1 }, { k: 'purchased', label: 'Purchased', r: 1 }, { k: 'conversion', label: 'Conv. %', r: 1 }], d.channels))}
      ${card('By device', table([{ k: 'device', label: 'Device' }, { k: 'sessions', label: 'Sessions', r: 1 }, { k: 'cart', label: 'Added to cart', r: 1 }, { k: 'checkout', label: 'Checkout', r: 1 }, { k: 'purchased', label: 'Purchased', r: 1 }, { k: 'conversion', label: 'Conv. %', r: 1 }], d.devices))}</div>
      <p class="muted">A session counts at a step only if the steps happened in order within that session. Purchases are recorded by the backend from real orders.</p>`;
  };
  $('#fd').onchange = $('#fc').onchange = load; await load();
}) };

// ================= 10. Traffic sources =================
const DIMS = [['channel', 'Channels'], ['source_medium', 'Source / medium'], ['campaign', 'UTM campaign'], ['referrer', 'Referral sites'], ['landing', 'Landing pages'], ['term', 'UTM term'], ['content', 'UTM content'], ['country', 'Countries'], ['device', 'Devices']];
PAGES.sources = { title: 'Traffic Sources', render: dated(async (el, _a, r) => {
  const dim = App.state.dim || 'channel';
  const d = await api('/sources?' + qs({ ...r, dim }));
  el.innerHTML = `<div class="tabs">${DIMS.map(([k, l]) => `<button data-d="${k}" class="${k === dim ? 'on' : ''}">${l}</button>`).join('')}<span style="flex:1"></span>${csvLink('/sources', { ...r, dim })}</div>
    <div class="grid g2">${card('Sessions by ' + dim.replace('_', ' '), '<canvas id="sc"></canvas>')}${card('Sessions over time by channel', '<canvas id="sc2"></canvas>')}</div>
    ${card('Detail', table([{ k: 'name', label: dim.replace('_', ' / ') }, { k: 'sessions', label: 'Sessions', r: 1 }, { k: 'visitors', label: 'Visitors', r: 1 }, { k: 'new_visitors', label: 'New', r: 1 }, { k: 'engagement_rate', label: 'Engaged %', r: 1 }, { k: 'avg_active_s', label: 'Avg active (s)', r: 1 }, { k: 'conversions', label: 'Orders', r: 1 }, { k: 'conversion_rate', label: 'Conv. %', r: 1 }, { k: 'revenue', label: 'Revenue', r: 1, f: fmt.money }], d.rows))}
    <p class="muted">Source classification uses UTM parameters first, then ad click ids (gclid, fbclid, ttclid, msclkid), then the referring site. Revenue is attributed to the session in which the order was placed.</p>`;
  $$('.tabs button').forEach((b) => (b.onclick = () => { App.state.dim = b.dataset.d; save(); PAGES.sources.render(el); }));
  const top = d.rows.slice(0, 10);
  chart('sc', { type: 'bar', data: { labels: top.map((x) => x.name), datasets: [{ label: 'Sessions', data: top.map((x) => x.sessions), backgroundColor: COLORS[0] }, { label: 'Orders', data: top.map((x) => x.conversions), backgroundColor: COLORS[2] }] }, options: { indexAxis: 'y' } });
  const days = [...new Set(d.series.map((s) => s.d))], chs = [...new Set(d.series.map((s) => s.channel))];
  chart('sc2', { type: 'bar', data: { labels: days, datasets: chs.map((c, i) => ({ label: c, data: days.map((dd) => d.series.find((s) => s.d === dd && s.channel === c)?.n || 0), backgroundColor: COLORS[i % COLORS.length] })) }, options: { scales: { x: { stacked: true }, y: { stacked: true } } } });
}) };

// ================= 11. Campaign performance =================
PAGES.campaigns = { title: 'Campaign Performance', render: dated(async (el, _a, r, rerun) => {
  const model = App.state.model || 'lnd';
  const d = await api('/campaigns?' + qs({ ...r, model }));
  const tot = d.rows.reduce((a, x) => ({ rev: a.rev + x.revenue, spend: a.spend + x.spend, orders: a.orders + x.orders, sessions: a.sessions + x.sessions }), { rev: 0, spend: 0, orders: 0, sessions: 0 });
  el.innerHTML = `<div class="tabs">${[['lnd', 'Last non-direct click'], ['last', 'Last click'], ['first', 'First click']].map(([k, l]) => `<button data-m="${k}" class="${k === model ? 'on' : ''}">${l}</button>`).join('')}<span style="flex:1"></span>${csvLink('/campaigns', { ...r, model })}</div>
    <div class="kpis">${kpi('Campaign sessions', fmt.n(tot.sessions))}${kpi('Attributed orders', fmt.n(tot.orders))}${kpi('Attributed revenue', fmt.money(tot.rev))}${kpi('Recorded ad spend', fmt.money(tot.spend))}${kpi('Blended ROAS', tot.spend ? (tot.rev / tot.spend).toFixed(2) + '×' : '–', 'needs spend entries below')}${kpi('Unattributed orders', fmt.n(d.unattributed.orders), fmt.money(d.unattributed.revenue))}</div>
    ${card('Campaigns', table([{ k: 'campaign', label: 'Campaign' }, { label: 'Source / medium', html: (x) => esc(`${x.source}/${x.medium}`) }, { k: 'sessions', label: 'Sessions', r: 1 }, { k: 'new_visitors', label: 'New visitors', r: 1 }, { k: 'engagement_rate', label: 'Engaged %', r: 1 }, { k: 'orders', label: 'Orders', r: 1 }, { k: 'conversion_rate', label: 'Conv. %', r: 1 }, { k: 'revenue', label: 'Revenue', r: 1, f: fmt.money }, { k: 'aov', label: 'AOV', r: 1, f: fmt.money }, { k: 'spend', label: 'Spend', r: 1, f: fmt.money }, { k: 'roas', label: 'ROAS', r: 1, f: (v) => (v === null ? '–' : v + '×') }, { k: 'cpa', label: 'CPA', r: 1, f: (v) => (v === null ? '–' : fmt.money(v)) }], d.rows, { empty: 'No campaign-tagged traffic yet. Tag ad links with utm_source, utm_medium and utm_campaign.' }))}
    ${allowed('campaigns.manage') ? card('Record ad spend (for ROAS / CPA)', `<form id="sp" class="form-grid"><label>Campaign (utm_campaign)<input id="spc" required></label><label>Source<input id="sps" placeholder="google"></label><label>Medium<input id="spm" placeholder="cpc"></label><label>Day<input type="date" id="spd" value="${today()}" required></label><label>Amount (${esc(App.cfg.currency)})<input type="number" step="0.01" min="0" id="spa" required></label><label>&nbsp;<button class="btn primary">Add spend</button></label></form><p id="spm2"></p>
      ${table([{ k: 'day', label: 'Day' }, { k: 'campaign', label: 'Campaign' }, { k: 'source', label: 'Source' }, { k: 'medium', label: 'Medium' }, { k: 'amount', label: 'Amount', r: 1, f: fmt.money }, { label: '', html: (s) => `<button class="btn sm" data-del="${s.id}">Delete</button>` }], d.spend, { empty: 'No spend recorded.' })}`) : ''}`;
  $$('.tabs button').forEach((b) => (b.onclick = () => { App.state.model = b.dataset.m; save(); rerun(); }));
  const sp = $('#sp'); if (sp) sp.onsubmit = async (e) => { e.preventDefault(); try { await api('/campaigns/spend', { method: 'POST', body: { campaign: $('#spc').value, source: $('#sps').value, medium: $('#spm').value, day: $('#spd').value, amount: $('#spa').value } }); rerun(); } catch (er) { $('#spm2').innerHTML = `<span class="err">${esc(er.message)}</span>`; } };
  $$('[data-del]').forEach((b) => (b.onclick = async () => { await api('/campaigns/spend/' + b.dataset.del, { method: 'DELETE' }); rerun(); }));
}) };

// ================= 7. Heatmaps =================
const VPW = { d: 1280, t: 820, m: 390 };
function ramp() { const c = document.createElement('canvas'); c.width = 256; c.height = 1; const g = c.getContext('2d'), gr = g.createLinearGradient(0, 0, 256, 0); [[0, '#3b5bdb'], [.25, '#2fb6b6'], [.5, '#6fd16f'], [.72, '#f5d742'], [.88, '#ef8a2f'], [1, '#d62828']].forEach(([o, col]) => gr.addColorStop(o, col)); g.fillStyle = gr; g.fillRect(0, 0, 256, 1); return g.getImageData(0, 0, 256, 1).data; }
function drawClicks(cv, W, H, pts, k = 1) { // k = how much smaller the picture is drawn (phones refuse very large canvases)
  const R = 30 * k;
  const off = document.createElement('canvas'); off.width = W; off.height = H; const g = off.getContext('2d'), max = Math.max(1, ...pts.map((p) => p.n));
  for (const p of pts) { const x = (p.x / 100) * W, y = (p.y + 12) * k, gr = g.createRadialGradient(x, y, 0, x, y, R); gr.addColorStop(0, `rgba(0,0,0,${Math.min(1, 0.25 + (p.n / max) * 0.75)})`); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(x - R, y - R, R * 2, R * 2); }
  const img = g.getImageData(0, 0, W, H), pal = ramp();
  for (let i = 0; i < img.data.length; i += 4) { const a = img.data[i + 3]; if (!a) continue; const j = Math.min(255, a) * 4; img.data[i] = pal[j]; img.data[i + 1] = pal[j + 1]; img.data[i + 2] = pal[j + 2]; img.data[i + 3] = Math.min(220, a * 1.1); }
  cv.getContext('2d').putImageData(img, 0, 0);
}
function drawBands(cv, W, H, vals, label, fs = 14) {
  const g = cv.getContext('2d'), pal = ramp(), max = Math.max(1e-9, ...vals), bh = H / vals.length;
  vals.forEach((v, i) => { const j = Math.round((v / max) * 255) * 4; g.fillStyle = `rgba(${pal[j]},${pal[j + 1]},${pal[j + 2]},.45)`; g.fillRect(0, i * bh, W, bh); g.fillStyle = '#111'; g.font = `bold ${fs}px system-ui`; g.fillText(label(v, i), fs * 0.7, i * bh + fs * 1.4); });
}
PAGES.heatmaps = { title: 'Heatmaps', render: dated(async (el, _a, r) => {
  const pages = await api('/heatmap/pages?' + qs(r));
  const h = App.state.hm || (App.state.hm = { vp: 'd', mode: 'clicks' }), phone = matchMedia('(max-width:900px)').matches;
  if (phone && !h.ph) { h.vp = 'm'; h.ph = 1; } // on a phone, start with the phone view
  el.innerHTML = `<div class="grid hm-grid"><label class="hm-pick">Page<select id="hp">${pages.map((p) => `<option value="${esc(p.path)}">${esc(p.path)} · ${fmt.n(p.views)} views</option>`).join('')}</select></label><div class="hm-list">${card('Pages', table([{ k: 'path', label: 'Page' }, { k: 'views', label: 'Views', r: 1 }, { k: 'clicks', label: 'Clicks', r: 1 }], pages, { onRow: (p) => { h.path = p.path; show(); }, empty: 'No pages tracked in this period.' }))}</div>
    <div id="hv">${empty('Pick a page to see where visitors click, how far they scroll and where attention dwells.')}</div></div>`;
  if (!h.path && pages.length) h.path = pages[0].path;
  const hp = $('#hp'); hp.value = h.path || ''; hp.onchange = () => { h.path = hp.value; save(); show(); };
  async function show() {
    if (!h.path) return;
    const d = await api('/heatmap?' + qs({ ...r, path: h.path, vp: h.vp }));
    const W = VPW[h.vp], H = Math.max(600, d.doc_height || 1600), previewable = !/^\/(order-confirmation)/.test(h.path);
    $('#hv').innerHTML = `<div class="toolbar hm-bar"><b>${esc(h.path)}</b><span class="sp"></span><div class="tabs" style="margin:0">${[['d', 'Desktop'], ['t', 'Tablet'], ['m', 'Mobile']].map(([k, l]) => `<button data-vp="${k}" class="${h.vp === k ? 'on' : ''}">${l}</button>`).join('')}</div><div class="tabs" style="margin:0">${[['clicks', 'Clicks'], ['scroll', 'Scroll depth'], ['attention', 'Attention']].map(([k, l]) => `<button data-mode="${k}" class="${h.mode === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      <div class="kpis hm-kpis">${kpi('Page views', fmt.n(d.pageviews), VPW[h.vp] + 'px viewport')}${kpi('Clicks', fmt.n(d.clicks_total))}${kpi('Rage clicks', fmt.n(d.rage_clicks), 'rapid repeated clicks')}</div>
      <div class="toolbar"><small>Cold</small><div class="legend"></div><small>Hot</small></div>
      <div class="hm-view"><div id="hm-box" style="width:100%;overflow:hidden"><div class="hm-wrap" id="hmw" style="width:${W}px;height:${H}px">${previewable ? `<iframe src="${esc(h.path)}" width="${W}" height="${H}" scrolling="no" title="Page preview" tabindex="-1"></iframe>` : ''}<canvas id="hmc" style="width:${W}px;height:${H}px"></canvas></div></div></div>
      <div class="grid g2 hm-more" style="margin-top:16px">${card('Most clicked elements', table([{ k: 'label', label: 'Label', f: (v, x) => v || (phone ? x.selector : '–') }, { k: 'selector', label: 'Element' }, { k: 'n', label: 'Clicks', r: 1 }, { k: 'rage', label: 'Rage', r: 1 }], d.top_elements, { empty: 'No clicks recorded.' }))}${card('Scroll reach', '<canvas id="sr"></canvas>')}</div>`;
    const box = $('#hm-box'), sc = Math.min(1, box.clientWidth / W); $('#hmw').style.transform = `scale(${sc})`; box.style.height = H * sc + 'px';
    const cv = $('#hmc'), k = Math.min(1, Math.sqrt(8e6 / (W * H))), cw = cv.width = Math.round(W * k), ch = cv.height = Math.round(H * k), fs = Math.min(34, 13 / sc) * k;
    if (h.mode === 'clicks') drawClicks(cv, cw, ch, d.clicks, k); else if (h.mode === 'scroll') drawBands(cv, cw, ch, d.scroll.map((s) => s.pct), (v) => `${Math.round(v)}% of visitors reached here`, fs); else drawBands(cv, cw, ch, d.attention.map((a) => a.seconds), (v) => `${v}s dwell`, fs);
    chart('sr', { type: 'line', data: { labels: d.scroll.map((s) => s.depth + '%'), datasets: [{ label: '% of visitors reaching depth', data: d.scroll.map((s) => s.pct), borderColor: COLORS[0], backgroundColor: COLORS[0] + '22', fill: true }] }, options: { scales: { y: { min: 0, max: 100 } } } });
    $$('[data-vp]').forEach((b) => (b.onclick = () => { h.vp = b.dataset.vp; save(); show(); })); $$('[data-mode]').forEach((b) => (b.onclick = () => { h.mode = b.dataset.mode; save(); show(); }));
  }
  show();
}) };
