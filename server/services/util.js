'use strict';
// Small, dependency-free helpers: user-agent parsing, geo lookup, traffic-source attribution, bot filter, rate limiting.
let geoip = null;
try { geoip = require('geoip-lite'); } catch { /* optional */ }

const BOT_RE = /bot|crawl|spider|slurp|facebookexternalhit|preview|lighthouse|pingdom|uptime|curl|wget|python-requests|httpclient|monitor|scrapy|phantom|node-fetch|axios|go-http/i;
const isBot = (ua, allowHeadless) => !ua || BOT_RE.test(ua) || (!allowHeadless && /headless/i.test(ua));

function parseUA(ua = '') {
  const device = /iPad|Tablet|PlayBook|Silk|(Android(?!.*Mobile))/i.test(ua) ? 'tablet' : /Mobi|iPhone|Android.*Mobile|Windows Phone/i.test(ua) ? 'mobile' : 'desktop';
  let browser = 'Other';
  if (/Instagram/i.test(ua)) browser = 'Instagram in-app';
  else if (/FBAN|FBAV/i.test(ua)) browser = 'Facebook in-app';
  else if (/TikTok|musical_ly|BytedanceWebview/i.test(ua)) browser = 'TikTok in-app';
  else if (/Edg\//.test(ua)) browser = 'Edge';
  else if (/OPR\/|Opera/.test(ua)) browser = 'Opera';
  else if (/SamsungBrowser/.test(ua)) browser = 'Samsung Internet';
  else if (/Firefox|FxiOS/.test(ua)) browser = 'Firefox';
  else if (/Chrome|CriOS/.test(ua)) browser = 'Chrome';
  else if (/Safari/.test(ua)) browser = 'Safari';
  let os = 'Other';
  if (/Windows/.test(ua)) os = 'Windows';
  else if (/iPhone|iPad|iPod/.test(ua)) os = 'iOS';
  else if (/Android/.test(ua)) os = 'Android';
  else if (/Mac OS X|Macintosh/.test(ua)) os = 'macOS';
  else if (/Linux|X11/.test(ua)) os = 'Linux';
  return { device, browser, os };
}

// Approximate geo only (country/region/city). IP is used transiently and NEVER stored.
function geo(req) {
  const h = req.headers;
  // CDN-provided headers win (Cloudflare, Vercel, CloudFront)
  const country = h['cf-ipcountry'] || h['x-vercel-ip-country'] || h['cloudfront-viewer-country'];
  if (country && country !== 'XX') return { country, region: h['x-vercel-ip-country-region'] || null, city: h['cf-ipcity'] ? decodeURIComponent(h['cf-ipcity']) : (h['x-vercel-ip-city'] ? decodeURIComponent(h['x-vercel-ip-city']) : null) };
  if (geoip) {
    const g = geoip.lookup(req.ip || '');
    if (g) return { country: g.country || null, region: g.region || null, city: g.city || null };
  }
  return { country: null, region: null, city: null };
}

const SEARCH = /(^|\.)(google|bing|duckduckgo|yahoo|yandex|baidu|ecosia|brave|startpage|qwant)\./i;
const SOCIAL = /(^|\.)(facebook|instagram|tiktok|twitter|x|t|pinterest|linkedin|youtube|snapchat|reddit|threads|whatsapp|wa)\.(com|me|co|net)$/i;
const MAIL = /(mail\.google|outlook|mail\.yahoo|webmail|mail\.)/i;
const SOCIAL_SRC = /facebook|instagram|fb|ig|tiktok|twitter|pinterest|linkedin|youtube|snapchat|reddit|threads/i;

function hostOf(u) { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return null; } }

// Returns {source, medium, campaign, term, content, channel, gclid, fbclid, ttclid, msclkid, referrer_host, landing_url}
function classify(landingUrl, referrer, ownHost) {
  let q = new URLSearchParams();
  try { q = new URL(landingUrl, 'http://x').searchParams; } catch {}
  const g = (k) => (q.get(k) || '').slice(0, 120) || null;
  const out = { source: g('utm_source'), medium: g('utm_medium'), campaign: g('utm_campaign'), term: g('utm_term'), content: g('utm_content'),
    gclid: g('gclid'), fbclid: g('fbclid'), ttclid: g('ttclid'), msclkid: g('msclkid') };
  let refHost = hostOf(referrer);
  if (refHost && ownHost && (refHost === ownHost || refHost.endsWith('.' + ownHost))) refHost = null; // internal
  out.referrer_host = refHost;
  const med = (out.medium || '').toLowerCase();
  if (!out.source && !med) {
    if (out.gclid) { out.source = 'google'; out.medium = 'cpc'; }
    else if (out.msclkid) { out.source = 'bing'; out.medium = 'cpc'; }
    else if (out.ttclid) { out.source = 'tiktok'; out.medium = 'paid_social'; }
    else if (out.fbclid) { out.source = 'facebook'; out.medium = 'social'; }
    else if (refHost) {
      out.source = refHost;
      out.medium = SEARCH.test(refHost) ? 'organic' : SOCIAL.test(refHost) ? 'social' : MAIL.test(refHost) ? 'email' : 'referral';
    } else { out.source = '(direct)'; out.medium = '(none)'; }
  } else {
    out.source = out.source || refHost || '(not set)';
    out.medium = out.medium || (refHost ? 'referral' : '(not set)');
  }
  const m = (out.medium || '').toLowerCase(), s = (out.source || '').toLowerCase();
  let ch = 'Other';
  if (m === '(none)') ch = 'Direct';
  else if (/^(cpc|ppc|paidsearch|paid_search|sem)$/.test(m)) ch = 'Paid Search';
  else if (/^(paid_social|paidsocial|social_paid|paid-social|cpm_social)$/.test(m) || (/^(cpc|cpm)$/.test(m) && SOCIAL_SRC.test(s))) ch = 'Paid Social';
  else if (/^(display|banner|cpm|programmatic)$/.test(m)) ch = 'Display';
  else if (m === 'email' || m === 'e-mail' || m === 'newsletter') ch = 'Email';
  else if (m === 'sms') ch = 'SMS';
  else if (m === 'whatsapp') ch = 'WhatsApp';
  else if (m === 'affiliate') ch = 'Affiliate';
  else if (m === 'influencer') ch = 'Influencer';
  else if (m === 'social' || m === 'social-network' || m === 'social_media') ch = 'Organic Social';
  else if (m === 'organic') ch = 'Organic Search';
  else if (m === 'referral') ch = 'Referral';
  out.channel = ch;
  // Keep only attribution parameters in the stored landing URL (other params may contain personal data / tokens)
  const keep = new URLSearchParams();
  for (const k of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'gclid', 'fbclid', 'ttclid', 'msclkid']) if (q.get(k)) keep.set(k, q.get(k).slice(0, 120));
  let p = '/'; try { p = new URL(landingUrl, 'http://x').pathname; } catch {}
  out.landing_url = p + (keep.toString() ? '?' + keep.toString() : '');
  return out;
}
const hasCampaignSignal = (c) => !!(c.campaign || c.gclid || c.fbclid || c.ttclid || c.msclkid || (c.source && c.source !== '(direct)' && c.medium !== 'referral' && c.medium !== 'organic' && c.medium !== 'social' && c.medium !== 'email' && c.medium !== '(none)'));

// Render's own front door writes the visitor's address in this header (a visitor cannot fake it there). Without it everybody
// can look like one address, and the limits below would then count all visitors together.
function visitorIp(on = !!process.env.RENDER) {
  let told = false;
  return (req, res, next) => {
    const ip = on && req.get('cf-connecting-ip');
    if (ip && require('node:net').isIP(ip)) {
      if (!told) { told = true; console.log(`[proxy] hops=${(req.get('x-forwarded-for') || '').split(',').length} already_right=${req.ip === ip}`); } // no address is logged
      Object.defineProperty(req, 'ip', { value: ip, configurable: true });
    }
    next();
  };
}

// ---- Tiny in-memory rate limiter (swap for Redis in multi-node deployments)
function rateLimit({ windowMs, max, key = (req) => req.ip }) {
  const hits = new Map();
  setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (v.reset < now) hits.delete(k); }, windowMs).unref();
  return (req, res, next) => {
    const k = key(req), now = Date.now();
    let h = hits.get(k);
    if (!h || h.reset < now) { h = { n: 0, reset: now + windowMs }; hits.set(k, h); }
    if (++h.n > max) return res.status(429).json({ error: 'Too many requests' });
    next();
  };
}

const csvCell = (v) => {
  if (v === null || v === undefined) return '';
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // neutralise spreadsheet formula injection
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};
const toCsv = (rows, cols) => {
  cols = cols || (rows[0] ? Object.keys(rows[0]) : []);
  return [cols.join(','), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(','))].join('\n');
};

module.exports = { isBot, parseUA, geo, classify, hasCampaignSignal, hostOf, rateLimit, visitorIp, toCsv, csvCell };
