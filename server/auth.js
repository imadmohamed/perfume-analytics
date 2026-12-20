'use strict';
const db = require('./db');
const C = require('./crypto');
const cfg = require('./config');

const ROLES = {
  owner:     ['*'],
  admin:     ['analytics.read', 'customers.read_pii', 'recordings.view', 'campaigns.manage', 'settings.manage', 'privacy.manage', 'export.csv', 'inventory.manage', 'export.pii'],
  marketing: ['analytics.read', 'customers.read_pii', 'campaigns.manage', 'export.csv', 'export.pii'],
  analyst:   ['analytics.read', 'export.csv'],
  support:   ['analytics.read', 'customers.read_pii', 'recordings.view', 'privacy.manage', 'inventory.manage'],
};
const can = (role, perm) => !!ROLES[role] && (ROLES[role].includes('*') || ROLES[role].includes(perm));

const COOKIE = 'pa_admin';
const TTL = 8 * 3600 * 1000;

function audit(user, action, target, detail) {
  db.run('INSERT INTO audit_log(ts,user_id,user_email,action,target,detail) VALUES(?,?,?,?,?,?)',
    Date.now(), user?.id || null, user?.email || null, action, target || null, detail ? JSON.stringify(detail).slice(0, 2000) : null);
}

function ensureOwner() {
  // Recovery: set ADMIN_RESET=1 together with ADMIN_PASSWORD, redeploy, sign in, then remove ADMIN_RESET.
  if (process.env.ADMIN_RESET === '1' && cfg.ADMIN_PASSWORD) {
    const email = cfg.ADMIN_EMAIL.toLowerCase().trim(), h = C.hashPassword(cfg.ADMIN_PASSWORD.trim());
    const u = db.get('SELECT id FROM admin_users WHERE email=?', email);
    if (u) { db.run("UPDATE admin_users SET password_hash=?, active=1, role='owner', failed_logins=0, locked_until=0 WHERE id=?", h, u.id); db.run('DELETE FROM admin_sessions WHERE user_id=?', u.id); }
    else db.run('INSERT INTO admin_users(email,name,password_hash,role,created_at) VALUES(?,?,?,?,?)', email, 'Owner', h, 'owner', Date.now());
    console.warn(`[admin] ADMIN_RESET: password for ${email} was reset from ADMIN_PASSWORD. Remove ADMIN_RESET now.`);
    return;
  }
  if (db.get('SELECT 1 x FROM admin_users LIMIT 1')) return;
  const pw = cfg.ADMIN_PASSWORD || C.token(12);
  db.run('INSERT INTO admin_users(email,name,password_hash,role,created_at) VALUES(?,?,?,?,?)', cfg.ADMIN_EMAIL.toLowerCase(), 'Owner', C.hashPassword(pw), 'owner', Date.now());
  if (!cfg.ADMIN_PASSWORD) console.warn(`\n[admin] First run: created owner ${cfg.ADMIN_EMAIL} with password: ${pw}\n        (set ADMIN_PASSWORD to choose your own; change it after login)\n`);
}

function login(email, password) {
  const u = db.get('SELECT * FROM admin_users WHERE email=?', String(email || '').toLowerCase().trim());
  if (!u || !u.active) { C.hashPassword('x'); return { error: 'Invalid credentials' }; } // equalise timing
  if (u.locked_until > Date.now()) return { error: 'Account temporarily locked. Try again later.' };
  if (!C.verifyPassword(String(password || '').trim(), u.password_hash)) {
    const n = u.failed_logins + 1;
    db.run('UPDATE admin_users SET failed_logins=?, locked_until=? WHERE id=?', n >= 5 ? 0 : n, n >= 5 ? Date.now() + 15 * 60000 : 0, u.id);
    audit(u, 'login_failed');
    return { error: 'Invalid credentials' };
  }
  const t = C.token();
  db.run('INSERT INTO admin_sessions(token_hash,user_id,created_at,expires_at) VALUES(?,?,?,?)', C.hashToken(t), u.id, Date.now(), Date.now() + TTL);
  db.run('UPDATE admin_users SET failed_logins=0, locked_until=0, last_login=? WHERE id=?', Date.now(), u.id);
  audit(u, 'login');
  return { token: t, user: publicUser(u) };
}
const publicUser = (u) => ({ id: u.id, email: u.email, name: u.name, role: u.role, perms: ROLES[u.role] });

function authenticate(req, res, next) {
  const t = req.cookies?.[COOKIE];
  if (!t) return res.status(401).json({ error: 'Not signed in' });
  const s = db.get('SELECT s.*, u.email, u.name, u.role, u.active FROM admin_sessions s JOIN admin_users u ON u.id=s.user_id WHERE s.token_hash=?', C.hashToken(t));
  if (!s || s.expires_at < Date.now() || !s.active) return res.status(401).json({ error: 'Session expired' });
  // CSRF defence: state-changing calls must carry a custom header (cannot be sent cross-site without CORS preflight)
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.get('x-admin-csrf') !== '1') return res.status(403).json({ error: 'CSRF check failed' });
  req.admin = { id: s.user_id, email: s.email, name: s.name, role: s.role };
  next();
}
const requirePerm = (perm) => (req, res, next) => {
  if (!can(req.admin.role, perm)) { audit(req.admin, 'denied', req.path, { perm }); return res.status(403).json({ error: 'Not permitted for your role' }); }
  next();
};
function setCookie(res, token) {
  res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'strict', secure: cfg.SECURE_COOKIES, maxAge: TTL, path: '/' });
}
function logout(req, res) {
  const t = req.cookies?.[COOKIE];
  if (t) db.run('DELETE FROM admin_sessions WHERE token_hash=?', C.hashToken(t));
  res.clearCookie(COOKIE, { path: '/' });
}

module.exports = { ROLES, can, audit, ensureOwner, login, authenticate, requirePerm, setCookie, logout, publicUser, COOKIE };
