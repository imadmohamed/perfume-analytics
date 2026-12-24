'use strict';
// Core helpers for the admin SPA (no inline scripts: the admin CSP only allows same-origin scripts).
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const App = { me: null, cfg: {}, charts: [], state: JSON.parse(localStorage.getItem('pa_admin_state') || '{}'), pages: {}, cleanups: [] };
const PAGES = App.pages;
// Self-service password change: password only, confirmed with a code sent by SMS to the phone the owner registered.
async function changePasswordDialog() {
  let sec = { phone: null }; try { sec = await api('/me/security'); } catch {}
  const ov = document.createElement('div'); ov.className = 'overlay';
  ov.innerHTML = `<div class="dlg" role="dialog" aria-modal="true" aria-label="Change password"><h3>Change password</h3>
    <p class="muted">You can only change your password here. Your name, email and role are managed by the owner.</p>
    ${sec.phone ? `<label>New password (12+ characters)<input id="cp1" type="password" autocomplete="new-password"></label>
    <label>Repeat new password<input id="cp2" type="password" autocomplete="new-password"></label>
    <p><button class="btn" id="cps">Send code to ${esc(sec.phone)}</button></p>
    <label id="cpcw" hidden>6-digit code<input id="cpc" inputmode="numeric" maxlength="6" autocomplete="one-time-code"></label>
    <p><button class="btn primary" id="cpg" hidden>Change password</button></p>` : `<p class="err">No phone number is registered for your account, so a code cannot be sent. Ask the owner to add your phone number under Users.</p>`}
    <p id="cpm"></p><p><button class="btn" id="cpx">Close</button></p></div>`;
  document.body.appendChild(ov);
  const $$1 = (q) => ov.querySelector(q), msg = (t, bad) => ($$1('#cpm').innerHTML = `<span class="${bad ? 'err' : 'ok'}">${esc(t)}</span>`);
  $$1('#cpx').onclick = () => ov.remove();
  if (!sec.phone) return;
  $$1('#cps').onclick = async () => {
    if ($$1('#cp1').value !== $$1('#cp2').value) return msg('The two new passwords are not the same', true);
    if ($$1('#cp1').value.length < 12) return msg('New password must be at least 12 characters', true);
    try { const r = await api('/me/password/otp', { method: 'POST', body: {} }); msg(`Code sent to ${r.phone}. It expires in 5 minutes.`); $$1('#cpcw').hidden = false; $$1('#cpg').hidden = false; $$1('#cpc').focus(); } catch (e) { msg(e.message, true); }
  };
  $$1('#cpg').onclick = async () => {
    try { await api('/me/password', { method: 'POST', body: { next: $$1('#cp1').value, otp: $$1('#cpc').value } }); msg('Password changed. Other devices were signed out.'); ['#cp1', '#cp2', '#cpc'].forEach((q) => ($$1(q).value = '')); $$1('#cpg').hidden = true; } catch (e) { msg(e.message, true); }
  };
}

async function api(path, { method = 'GET', body } = {}) {
  const r = await fetch('/api/admin' + path, { method, credentials: 'include', headers: { 'content-type': 'application/json', 'x-admin-csrf': '1' }, body: body ? JSON.stringify(body) : undefined });
  if (r.status === 401) { showLogin(); throw new Error('Signed out'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
}
const qs = (o) => Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');

// ---------- formatting ----------
const nf = new Intl.NumberFormat('en-US');
const fmt = {
  n: (v) => (v === null || v === undefined ? '–' : nf.format(Math.round(v * 100) / 100)),
  money: (v) => `${App.cfg.currency || 'LKR'} ${nf.format(Math.round((v || 0) * 100) / 100)}`,
  pct: (v) => `${(v ?? 0).toFixed(1)}%`,
  dur: (s) => { s = Math.round(s || 0); if (s < 60) return s + 's'; const m = Math.floor(s / 60); return m < 60 ? `${m}m ${s % 60}s` : `${Math.floor(m / 60)}h ${m % 60}m`; },
  dt: (t) => t ? new Date(t).toLocaleString('en-GB', { timeZone: App.cfg.timezone, day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '–',
  date: (t) => t ? new Date(t).toLocaleDateString('en-GB', { timeZone: App.cfg.timezone, day: '2-digit', month: 'short', year: 'numeric' }) : '–',
  ago: (t) => { if (!t) return '–'; const s = Math.round((Date.now() - t) / 1000); return s < 60 ? s + 's ago' : s < 3600 ? Math.round(s / 60) + 'm ago' : s < 86400 ? Math.round(s / 3600) + 'h ago' : Math.round(s / 86400) + 'd ago'; },
  seg: (k) => String(k || '').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()),
};

// ---------- date range & global filters ----------
function today() { return new Date(Date.now() + tzOff()).toISOString().slice(0, 10); }
function tzOff() { const d = new Date(), p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: App.cfg.timezone || 'UTC', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(d).map((x) => [x.type, x.value])); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - d.getTime(); }
const addDays = (s, n) => new Date(Date.parse(s + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
function range() { if (!App.state.from || !App.state.to) preset(30); return { from: App.state.from, to: App.state.to }; }
function preset(n) { const t = today(); App.state.to = t; App.state.from = n === 0 ? t : addDays(t, -(n - 1)); App.state.preset = n; save(); }
const save = () => localStorage.setItem('pa_admin_state', JSON.stringify(App.state));

function dateControls(onChange) {
  const r = range();
  return `<select id="dp" aria-label="Date range">${[[0, 'Today'], [7, 'Last 7 days'], [30, 'Last 30 days'], [90, 'Last 90 days'], [-1, 'Custom']].map(([v, l]) => `<option value="${v}" ${(App.state.preset ?? -1) == v ? 'selected' : ''}>${l}</option>`).join('')}</select>
  <input type="date" id="df" value="${r.from}" aria-label="From"><input type="date" id="dt" value="${r.to}" aria-label="To"><button class="btn" id="dapply">Apply</button>`;
}
function bindDateControls(rerender) {
  $('#dp').onchange = (e) => { const v = +e.target.value; if (v >= 0) { preset(v); rerender(); } };
  $('#dapply').onclick = () => { App.state.from = $('#df').value; App.state.to = $('#dt').value; App.state.preset = -1; save(); rerender(); };
}

// ---------- UI building blocks ----------
const kpi = (l, v, s = '', dot = false) => `<div class="kpi"><div class="l">${dot ? '<span class="live-dot"></span>' : ''}${esc(l)}</div><div class="v">${v}</div><div class="s">${s}</div></div>`;
const card = (title, inner, extra = '') => `<div class="card ${extra}">${title ? `<h2>${title}</h2>` : ''}${inner}</div>`;
const empty = (msg) => `<div class="empty">${msg}</div>`;
const pill = (t, c = '') => `<span class="pill ${c}">${esc(t)}</span>`;

let tableSeq = 0; const tableRows = {};
function table(cols, rows, { onRow, empty: em = 'No data for this period yet.' } = {}) {
  if (!rows.length) return empty(em);
  const id = 't' + ++tableSeq; tableRows[id] = { rows, onRow };
  return `<div class="tw"><table data-t="${id}"><thead><tr>${cols.map((c) => `<th class="${c.r ? 'r' : ''}">${esc(c.label)}</th>`).join('')}</tr></thead><tbody>${rows.map((r, i) => `<tr data-i="${i}" class="${onRow ? 'click' : ''}">${cols.map((c) => `<td class="${c.r ? 'r' : ''}">${c.html ? c.html(r) : esc(c.f ? c.f(r[c.k], r) : r[c.k] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}
document.addEventListener('click', (e) => {
  const tr = e.target.closest('table[data-t] tr[data-i]'); if (!tr || e.target.closest('a,button,input,select')) return;
  const t = tableRows[tr.closest('table').dataset.t]; if (t?.onRow) t.onRow(t.rows[+tr.dataset.i]);
});

// ---------- charts (Chart.js) ----------
const COLORS = ['#5F452B', '#C3AE93', '#23211C', '#A8703A', '#8E877C', '#7A8060', '#B9563F', '#D9BE8C'];
function chart(id, cfg) {
  const el = document.getElementById(id); if (!el) return;
  Chart.defaults.font.family = "'Inter Tight',Inter,system-ui,sans-serif"; Chart.defaults.color = '#4B463F';
  const c = new Chart(el, { ...cfg, options: { responsive: true, maintainAspectRatio: true, plugins: { legend: { display: (cfg.data.datasets.length > 1) || cfg.type === 'doughnut', position: 'bottom' } }, ...(cfg.options || {}) } });
  App.charts.push(c); return c;
}
const killCharts = () => { App.charts.forEach((c) => c.destroy()); App.charts = []; App.cleanups.forEach((f) => f()); App.cleanups = []; };
const hbar = (rows, key = 'sessions', label = 'name', total) => { const max = Math.max(1, ...rows.map((r) => r[key])), sum = total || rows.reduce((a, r) => a + r[key], 0) || 1; return rows.map((r) => `<div style="margin:5px 0"><div class="bar"><i style="width:${(r[key] / max) * 100}%"></i><span>${esc(r[label])} · ${fmt.n(r[key])} (${Math.round((r[key] / sum) * 100)}%)</span></div></div>`).join('') || empty('No data yet.'); };

// ---------- drawer ----------
function openDrawer(html) { $('#dbody').innerHTML = html; $('#drawer').hidden = false; }
$('#dclose').onclick = () => { $('#drawer').hidden = true; };
$('#drawer').onclick = (e) => { if (e.target.id === 'drawer') $('#drawer').hidden = true; };

const csvLink = (path, params) => `<a class="btn" href="/api/admin${path}?${qs({ ...params, format: 'csv' })}" download>Export CSV</a>`;
const allowed = (perm) => App.me && (App.me.perms.includes('*') || App.me.perms.includes(perm));
const SEGLABEL = { new_visitors: 'New visitors', returning_visitors: 'Returning visitors', interested: 'Interested', high_intent: 'High intent', abandoned_cart: 'Abandoned cart', first_time_buyers: 'First-time buyers', repeat_buyers: 'Repeat buyers', vip: 'VIP', inactive: 'Inactive' };
const segPills = (s) => (Array.isArray(s) ? s : String(s || '').split(',').filter(Boolean)).map((x) => pill(SEGLABEL[x] || x, x === 'vip' ? 'y' : x === 'high_intent' ? 'g' : x === 'abandoned_cart' || x === 'inactive' ? 'r' : 'b')).join('');

// ---------- router ----------
const NAV = [
  ['Analytics', [['overview', 'Overview'], ['live', 'Live Visitors'], ['activity', 'Visitor Activity'], ['journey', 'Customer Journey'], ['funnel', 'Conversion Funnel'], ['sources', 'Traffic Sources'], ['campaigns', 'Campaign Performance']]],
  ['Behaviour', [['heatmaps', 'Heatmaps'], ['recordings', 'Session Recordings', 'recordings.view'], ['carts', 'Abandoned Carts'], ['products', 'Products & Stock']]],
  ['CRM', [['orders', 'Orders', 'customers.read_pii'], ['reviews', 'Customer Feedback', 'customers.read_pii'], ['customers', 'Customer Profiles', 'customers.read_pii'], ['segments', 'Customer Segments'], ['marketing', 'Marketing Automation'], ['blog', 'Blog', 'campaigns.manage']]],
  ['Configuration', [['integrations', 'Integrations', 'settings.manage'], ['privacy', 'Privacy & Data', 'privacy.manage'], ['settings', 'Settings', 'settings.manage'], ['users', 'Users & Roles', 'users.manage']]],
];
function buildNav() {
  $('#nav').innerHTML = NAV.map(([g, items]) => `<div class="grp">${g}</div>${items.filter(([, , p]) => !p || allowed(p)).map(([k, l]) => `<a href="#/${k}" data-k="${k}">${l}</a>`).join('')}`).join('');
  $('#who').innerHTML = `${esc(App.me.name || App.me.email)}<br><small>${esc(App.me.role)}</small><br><button class="btn sm" id="chpw">Change password</button> <button class="btn sm" id="logout">Sign out</button>`;
  $('#chpw').onclick = changePasswordDialog;
  $('#logout').onclick = async () => { await fetch('/api/admin/logout', { method: 'POST', credentials: 'include', headers: { 'x-admin-csrf': '1' } }); location.hash = ''; showLogin(); };
}
async function route() {
  killCharts();
  const [k, ...arg] = (location.hash.replace(/^#\//, '') || 'overview').split('/');
  const def = PAGES[k] || PAGES.overview;
  $$('#nav a').forEach((a) => a.classList.toggle('on', a.dataset.k === (PAGES[k] ? k : 'overview')));
  $('#title').textContent = def.title; $('#filters').innerHTML = ''; $('#page').innerHTML = '<p class="muted">Loading…</p>';
  try { await def.render($('#page'), arg); } catch (e) { if (e.message !== 'Signed out') $('#page').innerHTML = `<div class="empty err">${esc(e.message)}</div>`; }
}
window.addEventListener('hashchange', () => { sideMenu(false); route(); });
// phones: the side bar slides in from the left
function sideMenu(on) {
  const s = $('#side'), was = s.classList.contains('open'); if (on === was) return;
  s.classList.toggle('open', on); $('#mshade').hidden = !on; $('#mopen').setAttribute('aria-expanded', on); document.body.style.overflow = on ? 'hidden' : '';
  if (on) { const a = $('#nav a.on'); if (a) { a.scrollIntoView({ block: 'center' }); a.focus({ preventScroll: true }); } } else $('#mopen').focus({ preventScroll: true });
}
$('#mopen').onclick = () => sideMenu(!$('#side').classList.contains('open'));
$('#mshade').onclick = () => sideMenu(false);
$('#nav').addEventListener('click', (e) => { if (e.target.closest('a')) sideMenu(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') sideMenu(false); });
function showLogin() { sideMenu(false); $('#app').hidden = true; $('#login').hidden = false; }
async function start() {
  try { const m = await api('/me'); App.me = m.user; App.cfg = { timezone: m.timezone, currency: m.currency }; } catch { return showLogin(); }
  $('#login').hidden = true; $('#app').hidden = false; buildNav(); route();
  if (allowed('customers.read_pii')) api('/reviews?status=pending').then((d) => setBadge(d.counts.pending || 0)).catch(() => {});
}
