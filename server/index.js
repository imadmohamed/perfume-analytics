'use strict';
const path = require('path');
const fs = require('fs');
const express = require('express');
const cookieParser = require('cookie-parser');
const cfg = require('./config');
const db = require('./db');
const A = require('./auth');
const U = require('./services/util');
const commerce = require('./services/commerce');
const automation = require('./services/automation');
const jobs = require('./jobs');

commerce.seedProducts();
automation.seedTemplates();
require('./db').run("UPDATE outbox SET status='failed', error='The server restarted while sending. It may or may not have arrived.' WHERE status='sending'");
A.ensureOwner();

const PUB = path.join(cfg.ROOT, 'public');

function base() {
  const app = express();
  app.disable('x-powered-by');
  app.use('/brand', express.static(path.join(PUB, 'brand'), { maxAge: '7d', index: false }));
  app.set('trust proxy', cfg.TRUST_PROXY === '1' ? 1 : cfg.TRUST_PROXY);
  app.use(oldAddress());
  app.use(cookieParser());
  app.use((req, res, next) => {
    res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', 'Permissions-Policy': 'camera=(), microphone=(), geolocation=()' });
    if (cfg.PROD) res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    next();
  });
  return app;
}
// Pages opened on the old Render address go to the shop's own domain, so links already shared keep working.
// /healthz stays (Render needs it) and /api stays (tabs still open on the old address finish what they were doing).
// 302, not 301: browsers remember a 301 for good, which would leave no way back if the domain ever has a problem.
function oldAddress() {
  let from, to;
  try { from = new URL(process.env.RENDER_EXTERNAL_URL).host; to = new URL(cfg.STORE_ORIGIN); } catch { return (req, res, next) => next(); }
  return (req, res, next) => {
    if (from === to.host || req.get('host') !== from || !['GET', 'HEAD'].includes(req.method) || req.path === '/healthz' || req.path.startsWith('/api/')) return next();
    res.set('Cache-Control', 'no-store').redirect(302, to.origin + req.originalUrl);
  };
}
// Credentialed CORS only for the configured origins (when store / admin are hosted on different origins)
function cors(origins) {
  const set = new Set(origins.filter(Boolean));
  return (req, res, next) => {
    const o = req.get('origin');
    if (o && set.has(o)) {
      res.set({ 'Access-Control-Allow-Origin': o, 'Access-Control-Allow-Credentials': 'true', 'Access-Control-Allow-Headers': 'content-type,x-admin-csrf,x-pa-path', 'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS', Vary: 'Origin' });
      if (req.method === 'OPTIONS') return res.status(204).end();
    }
    next();
  };
}

function mountStore(app) {
  app.get('/healthz', (req, res) => res.json({ ok: true }));
  const T = require('./routes/track');
  app.use('/api/t/recording', cors([cfg.STORE_ORIGIN]), T.recordings);
  app.use('/api/t', cors([cfg.STORE_ORIGIN]), T.router);
  app.use('/api/store', cors([cfg.STORE_ORIGIN]), require('./routes/store'));
  app.get('/img/:id.svg', (req, res) => {
    const p = db.get('SELECT hue,name,brand FROM products WHERE id=?', req.params.id);
    res.type('image/svg+xml').set('Cache-Control', 'public, max-age=3600').send(commerce.bottleSvg(p));
  });
  // Allow the admin app (same or different origin) to frame storefront pages for the heatmap viewer
  const frame = cfg.ADMIN_ORIGIN ? `frame-ancestors 'self' ${cfg.ADMIN_ORIGIN}` : "frame-ancestors 'self'";
  app.use((req, res, next) => { res.set('Content-Security-Policy', frame); next(); });
  fs.mkdirSync(path.join(cfg.DATA_DIR, 'uploads'), { recursive: true });
  app.use('/uploads', express.static(path.join(cfg.DATA_DIR, 'uploads'), { maxAge: '7d', index: false, dotfiles: 'deny', setHeaders: (res) => res.set({ 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; img-src 'self'" }) }));
  app.use('/vendor', express.static(path.join(PUB, 'vendor'), { maxAge: '7d' }));
  const share = require('./services/share');
  app.get('/product/:id', (req, res) => res.set('Cache-Control', 'no-cache').type('html').send(share.productPage(req.params.id)));
  app.get(['/', '/index.html'], (req, res) => res.set('Cache-Control', 'no-cache').type('html').send(share.homePage()));
  app.get('/share/:id.jpg', (req, res, next) => { share.jpeg(req.params.id).then((f) => res.set('Cache-Control', 'public, max-age=86400').type('jpg').sendFile(f, { dotfiles: 'allow' })).catch(next); });
  app.get('/order/:id', (req, res) => res.sendFile(path.join(PUB, 'store', 'order.html')));
  app.use(express.static(path.join(PUB, 'store'), { extensions: ['html'], index: 'index.html' }));
  app.get('/tracker.js', (req, res) => res.sendFile(path.join(PUB, 'tracker.js')));
}

function mountAdmin(app, prefix = '/admin') {
  app.use('/api/admin', cors([cfg.ADMIN_ORIGIN]));
  const loginLimit = U.rateLimit({ windowMs: 15 * 60000, max: +process.env.LOGIN_RATE_MAX || 20 });
  app.post('/api/admin/login', loginLimit, express.json(), (req, res) => {
    const r = A.login(req.body?.email, req.body?.password);
    if (r.error) return res.status(401).json({ error: r.error });
    A.setCookie(res, r.token); res.json({ user: r.user });
  });
  app.post('/api/admin/logout', (req, res) => { A.logout(req, res); res.json({ ok: true }); });
  const admin = require('./routes/admin'), admin2 = require('./routes/admin2');
  app.use('/api/admin', A.authenticate, admin.router, admin2);
  app.use(prefix, (req, res, next) => { res.set({ 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; connect-src 'self'; frame-src 'self' " + (cfg.STORE_ORIGIN || '') + "; frame-ancestors 'none'" }); next(); });
  app.use(prefix, express.static(path.join(PUB, 'admin')));
  app.use('/admin-vendor', express.static(path.join(PUB, 'vendor')));
}

function errors(app) {
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Payload too large' });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON' });
    if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message });
    console.error('[error]', req.method, req.path, err);
    res.status(500).json({ error: 'Server error' });
  });
}

function createApps() {
  const adminPort = +process.env.ADMIN_PORT || 0;
  const store = base(); mountStore(store);
  if (!adminPort) { mountAdmin(store); errors(store); return { store }; }
  const admin = base(); mountAdmin(admin, '/'); admin.get('/', (req, res) => res.sendFile(path.join(PUB, 'admin', 'index.html'))); errors(store); errors(admin);
  return { store, admin, adminPort };
}

function start() {
  const { store, admin, adminPort } = createApps();
  const s = store.listen(cfg.PORT, () => console.log(`Storefront + tracking API : http://localhost:${cfg.PORT}${admin ? '' : '\nAdmin dashboard           : http://localhost:' + cfg.PORT + '/admin/'}`));
  if (admin) admin.listen(adminPort, () => console.log(`Admin dashboard (separate): http://localhost:${adminPort}/`));
  if (!cfg.DISABLE_JOBS) jobs.start();
  return s;
}
module.exports = { createApps, start, jobs };
if (require.main === module) start();
