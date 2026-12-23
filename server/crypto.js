'use strict';
const crypto = require('crypto');
const { keys } = require('./config');

// ---- Field-level encryption (AES-256-GCM). Format: v1.<iv>.<tag>.<ciphertext> (base64url)
function encrypt(plain) {
  if (plain === null || plain === undefined || plain === '') return null;
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', keys.enc, iv);
  const ct = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  const tag = c.getAuthTag();
  return ['v1', iv.toString('base64url'), tag.toString('base64url'), ct.toString('base64url')].join('.');
}
function decrypt(blob) {
  if (!blob) return null;
  const [v, iv, tag, ct] = String(blob).split('.');
  if (v !== 'v1') return null;
  const d = crypto.createDecipheriv('aes-256-gcm', keys.enc, Buffer.from(iv, 'base64url'));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8');
}

// ---- Blind index: deterministic keyed hash so we can look up by email/phone without storing plaintext.
const blind = (v) => v ? crypto.createHmac('sha256', keys.blind).update(String(v)).digest('hex') : null;

const normEmail = (e) => String(e || '').trim().toLowerCase();
const normPhone = (p) => {
  let s = String(p || '').trim().replace(/[^\d+]/g, '');
  if (s.startsWith('00')) s = '+' + s.slice(2);
  if (/^0\d{9}$/.test(s)) s = '+94' + s.slice(1); // Sri Lankan local form: 0771234567
  else if (/^94\d{9}$/.test(s)) s = '+' + s;
  return s;
};
const isEmail = (e) => /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/.test(e);
const isPhone = (p) => /^\+?\d{7,15}$/.test(p);

// ---- Plain SHA-256 of normalised value: required by Meta / TikTok / Google for matching. Only used with marketing consent.
const sha256 = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');

// ---- Passwords (scrypt)
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const h = crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return `s1$${salt.toString('base64url')}$${h.toString('base64url')}`;
}
function verifyPassword(pw, stored) {
  try {
    const [v, s, h] = String(stored).split('$');
    if (v !== 's1') return false;
    const hh = crypto.scryptSync(pw, Buffer.from(s, 'base64url'), 64, { N: 16384, r: 8, p: 1 });
    return crypto.timingSafeEqual(hh, Buffer.from(h, 'base64url'));
  } catch { return false; }
}

// ---- Tokens
const uuid = () => crypto.randomUUID();
const token = (n = 32) => crypto.randomBytes(n).toString('base64url');
const hashToken = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const mac = crypto.createHmac('sha256', keys.hmac).update(body).digest('base64url');
  return `${body}.${mac}`;
}
function unsign(tok) {
  const [body, mac] = String(tok || '').split('.');
  if (!body || !mac) return null;
  const exp = crypto.createHmac('sha256', keys.hmac).update(body).digest('base64url');
  const a = Buffer.from(mac), b = Buffer.from(exp);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString());
    if (p.exp && Date.now() > p.exp) return null;
    return p;
  } catch { return null; }
}

// ---- Display masking for roles without PII access
function maskEmail(e) {
  if (!e) return '';
  const [u, d] = e.split('@');
  return (u ? u[0] : '') + '***@' + (d || '');
}
function maskPhone(p) { return p ? p.slice(0, 4) + '****' + p.slice(-2) : ''; }
function maskName(n) { return n ? n.split(' ').map((w) => w[0] + '***').join(' ') : ''; }

module.exports = { encrypt, decrypt, blind, normEmail, normPhone, isEmail, isPhone, sha256, hashPassword, verifyPassword, uuid, token, hashToken, sign, unsign, maskEmail, maskPhone, maskName };
