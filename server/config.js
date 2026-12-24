'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const PROD = process.env.NODE_ENV === 'production';

// Keys: in production they MUST come from the environment (KMS / secret manager).
// In development they are generated once into data/.dev-keys.json (mode 0600).
function loadKeys() {
  const env = {
    enc: process.env.DATA_ENCRYPTION_KEY,
    blind: process.env.BLIND_INDEX_KEY,
    hmac: process.env.TOKEN_SIGNING_KEY,
  };
  if (env.enc && env.blind && env.hmac) return env;
  if (PROD) throw new Error('DATA_ENCRYPTION_KEY, BLIND_INDEX_KEY and TOKEN_SIGNING_KEY are required in production');
  const file = path.join(DATA_DIR, '.dev-keys.json');
  let k = {};
  if (fs.existsSync(file)) k = JSON.parse(fs.readFileSync(file, 'utf8'));
  let changed = false;
  for (const n of ['enc', 'blind', 'hmac']) {
    if (!k[n]) { k[n] = crypto.randomBytes(32).toString('base64'); changed = true; }
  }
  if (changed) {
    fs.writeFileSync(file, JSON.stringify(k), { mode: 0o600 });
    console.warn('[security] Generated development encryption keys in', file, '- use env vars / a KMS in production.');
  }
  return { enc: env.enc || k.enc, blind: env.blind || k.blind, hmac: env.hmac || k.hmac };
}

const keys = loadKeys();
for (const [n, v] of Object.entries(keys)) {
  if (Buffer.from(v, 'base64').length !== 32) throw new Error(`Key "${n}" must be 32 bytes, base64 encoded`);
}

module.exports = {
  ROOT, DATA_DIR, PROD,
  PORT: +process.env.PORT || 3000,
  DB_FILE: process.env.DB_FILE || path.join(DATA_DIR, 'analytics.db'),
  // Public origin of the storefront and of the admin app (they may be different hosts).
  STORE_ORIGIN: process.env.STORE_ORIGIN || '',
  ADMIN_ORIGIN: process.env.ADMIN_ORIGIN || '',
  // Private address of the dashboard, e.g. "my-secret-name" for https://shop/my-secret-name/. Set it ONLY in the environment: this code is public.
  ADMIN_PATH: (process.env.ADMIN_PATH || '').trim().replace(/^\/+|\/+$/g, ''),
  COOKIE_DOMAIN: process.env.COOKIE_DOMAIN || undefined,
  SECURE_COOKIES: PROD || process.env.SECURE_COOKIES === '1',
  TRUST_PROXY: process.env.TRUST_PROXY || (PROD ? '1' : 'loopback'),
  ALLOW_HEADLESS: process.env.ALLOW_HEADLESS === '1', // let tests/CI be counted as real traffic
  DISABLE_JOBS: process.env.DISABLE_JOBS === '1',
  ADMIN_EMAIL: process.env.ADMIN_EMAIL || 'owner@example.com',
  ADMIN_PASSWORD: process.env.ADMIN_PASSWORD || '',
  SMTP_URL: process.env.SMTP_URL || '',
  // The shop's own mailbox (domains.lk Mymail). It sends order and service emails only: the provider suspends it for promotions.
  // Marketing emails need a bulk-mail service, connected through SMTP_URL.
  SMTP_HOST: (process.env.SMTP_HOST || '').trim(), SMTP_PORT: +process.env.SMTP_PORT || 465, SMTP_USER: (process.env.SMTP_USER || '').trim(), SMTP_PASS: (process.env.SMTP_PASS || '').trim(),
  MAIL_FROM: process.env.MAIL_FROM || `Ceylon Dusk <${(process.env.SMTP_USER || 'hello@example.com').trim()}>`,
  // Sri Lankan SMS gateways (checked before Twilio). Notify.lk: user id + API key + approved sender id. Text.lk: API token + sender id.
  PAYHERE_MERCHANT_ID: (process.env.PAYHERE_MERCHANT_ID || '').trim(), PAYHERE_MERCHANT_SECRET: (process.env.PAYHERE_MERCHANT_SECRET || '').trim(), PAYHERE_SANDBOX: process.env.PAYHERE_SANDBOX === '1',
  NOTIFYLK_USER_ID: process.env.NOTIFYLK_USER_ID || '', NOTIFYLK_API_KEY: process.env.NOTIFYLK_API_KEY || '', NOTIFYLK_SENDER_ID: process.env.NOTIFYLK_SENDER_ID || '',
  TEXTLK_API_TOKEN: process.env.TEXTLK_API_TOKEN || '', TEXTLK_SENDER_ID: process.env.TEXTLK_SENDER_ID || '',
  TWILIO_SID: process.env.TWILIO_SID || '',
  TWILIO_TOKEN: process.env.TWILIO_TOKEN || '',
  TWILIO_FROM: process.env.TWILIO_FROM || '',
  WHATSAPP_TOKEN: process.env.WHATSAPP_TOKEN || '',
  WHATSAPP_PHONE_ID: process.env.WHATSAPP_PHONE_ID || '',
  keys: {
    enc: Buffer.from(keys.enc, 'base64'),
    blind: Buffer.from(keys.blind, 'base64'),
    hmac: Buffer.from(keys.hmac, 'base64'),
  },
};
