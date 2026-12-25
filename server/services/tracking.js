'use strict';
const db = require('../db');
const cfg = require('../config');
const C = require('../crypto');
const S = require('./settings');
const U = require('./util');
const scoring = require('./scoring');
const integrations = require('./integrations');

const VID = 'pa_vid', SID = 'pa_sid';
// Events the browser is allowed to report. Business events (cart, wishlist, checkout, purchase, sign_up, lead)
// are recorded ONLY by the backend so they can't be forged from the browser.
const CLIENT_EVENTS = new Set(['view_item', 'view_item_list', 'select_item', 'form_start', 'share']);
const ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

const cookieBase = () => ({ httpOnly: true, sameSite: 'lax', secure: cfg.SECURE_COOKIES, domain: cfg.COOKIE_DOMAIN, path: '/' });
const xid = (vid) => C.sha256('xid:' + vid).slice(0, 32);   // stable pseudonymous id for ad platforms (never the raw cookie id)

function getVisitor(req) {
  const id = req.cookies?.[VID];
  if (!id || !ID_RE.test(id)) return null;
  const v = db.get('SELECT * FROM visitors WHERE id=?', id);
  return v && v.consent_analytics ? v : null;
}

// ---------------- consent ----------------
function recordConsent(req, res, body, source = 'banner') {
  const b = body || {};
  const consentId = ID_RE.test(b.consent_id || '') ? b.consent_id : C.uuid();
  const gpc = !!b.gpc || req.get('sec-gpc') === '1';
  const ch = { analytics: !!b.analytics, recording: !!b.recording, marketing: !!b.marketing && !gpc, personalisation: !!b.personalisation };
  if (!ch.analytics) { ch.recording = false; ch.personalisation = false; } // recording & profile-linking depend on analytics
  const policy = S.get('consent').policy_version;
  let visitor = null;
  const existing = req.cookies?.[VID];

  if (ch.analytics) {
    visitor = existing && ID_RE.test(existing) ? db.get('SELECT * FROM visitors WHERE id=?', existing) : null;
    if (!visitor) {
      const id = C.token(18);
      db.run('INSERT INTO visitors(id, first_seen, last_seen) VALUES(?,?,?)', id, Date.now(), Date.now());
      visitor = db.get('SELECT * FROM visitors WHERE id=?', id);
    }
    db.run('UPDATE visitors SET consent_analytics=1, consent_recording=?, consent_marketing=?, consent_personalisation=? WHERE id=?', ch.recording, ch.marketing, ch.personalisation, visitor.id);
    res.cookie(VID, visitor.id, { ...cookieBase(), maxAge: 395 * 86400000 });
    if (!ch.personalisation && visitor.customer_id) require('./crm').unlinkVisitor(visitor.id);
  } else if (existing && ID_RE.test(existing)) {
    db.run('UPDATE visitors SET consent_analytics=0, consent_recording=0, consent_marketing=0, consent_personalisation=0 WHERE id=?', existing);
    if (db.get('SELECT customer_id FROM visitors WHERE id=?', existing)?.customer_id) require('./crm').unlinkVisitor(existing);
    res.clearCookie(VID, cookieBase()); res.clearCookie(SID, cookieBase());
  }
  db.run('INSERT INTO consent_log(ts,consent_id,visitor_id,policy_version,analytics,recording,marketing,personalisation,gpc,source) VALUES(?,?,?,?,?,?,?,?,?,?)',
    Date.now(), consentId, visitor?.id || null, policy, ch.analytics, ch.recording, ch.marketing, ch.personalisation, gpc, source);
  return { consent_id: consentId, policy_version: policy, ...ch, gpc };
}

// ---------------- sessions ----------------
function newSession(req, visitor, landingUrl, referrer, path) {
  const ua = U.parseUA(req.get('user-agent') || '');
  const g = U.geo(req);
  const ownHost = (req.hostname || '').replace(/^www\./, '');
  const a = U.classify(landingUrl || path || '/', referrer, ownHost);
  const id = C.token(14);
  const isNew = visitor.visit_count === 0 ? 1 : 0;
  const now = Date.now();
  db.run(`INSERT INTO sessions(id,visitor_id,started_at,last_activity,entry_path,exit_path,referrer,referrer_host,source,medium,campaign,term,content,channel,gclid,fbclid,ttclid,msclkid,landing_url,is_new_visitor,device_type,browser,os,country,region,city,customer_id)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    id, visitor.id, now, now, path || '/', path || '/', (referrer || '').slice(0, 300), a.referrer_host, a.source, a.medium, a.campaign, a.term, a.content, a.channel, a.gclid, a.fbclid, a.ttclid, a.msclkid, a.landing_url, isNew,
    ua.device, ua.browser, ua.os, g.country, g.region, g.city, visitor.customer_id);
  db.run('UPDATE visitors SET visit_count=visit_count+1, last_seen=?, country=?, region=?, city=?, device_type=?, browser=?, os=? WHERE id=?', now, g.country, g.region, g.city, ua.device, ua.browser, ua.os, visitor.id);
  if (isNew) db.run('UPDATE visitors SET first_referrer=?, first_landing=?, first_source=?, first_medium=?, first_campaign=?, first_channel=? WHERE id=?', a.referrer_host, a.landing_url, a.source, a.medium, a.campaign, a.channel, visitor.id);
  return db.get('SELECT * FROM sessions WHERE id=?', id);
}

function resolveSession(req, res, visitor, pv) {
  const timeout = S.get('tracking').session_timeout_min * 60000;
  const sid = req.cookies?.[SID];
  let s = sid && ID_RE.test(sid) ? db.get('SELECT * FROM sessions WHERE id=? AND visitor_id=?', sid, visitor.id) : null;
  if (s && Date.now() - s.last_activity > timeout) s = null;
  if (s && pv?.url) { // a new campaign click starts a new session (GA4 behaviour)
    const a = U.classify(pv.url, pv.referrer, (req.hostname || '').replace(/^www\./, ''));
    if (U.hasCampaignSignal(a) && (a.campaign !== s.campaign || a.source !== s.source || (a.gclid && a.gclid !== s.gclid) || (a.fbclid && a.fbclid !== s.fbclid))) s = null;
  }
  if (!s) {
    const fresh = db.get('SELECT * FROM visitors WHERE id=?', visitor.id);
    s = newSession(req, fresh, pv?.url, pv?.referrer, pv?.path);
    res?.cookie(SID, s.id, { ...cookieBase() });
  }
  return s;
}

// ---------------- core event recorder ----------------
function recordEvent(ctx, { name, eventId, path, productId, props, origin = 'client' }) {
  const { visitor, session } = ctx;
  const eid = eventId && ID_RE.test(eventId) ? eventId : C.uuid();
  const r = db.run('INSERT OR IGNORE INTO events(event_id,ts,visitor_id,session_id,customer_id,name,path,product_id,props,origin) VALUES(?,?,?,?,?,?,?,?,?,?)',
    eid, Date.now(), visitor.id, session.id, visitor.customer_id, name, path || null, productId || null, props ? JSON.stringify(props).slice(0, 4000) : null, origin);
  if (!r.changes) return { event_id: eid, duplicate: true };
  db.run('UPDATE sessions SET events=events+1, last_activity=?, converted=MAX(converted, ?) WHERE id=?', Date.now(), name === 'purchase' ? 1 : 0, session.id);
  const owners = [['v', visitor.id]]; if (visitor.customer_id && visitor.consent_personalisation) owners.push(['c', visitor.customer_id]);
  let kw = null;
  if (name === 'search') kw = scoring.keywordAffinities(props?.query);
  else if (name === 'view_item_list') kw = [['category', props?.category], ['family', props?.family], ['brand', props?.brand]].filter((x) => typeof x[1] === 'string' && x[1]);
  scoring.apply(owners, name, { productId, keywords: kw });
  integrations.enqueueFromEvent({ name, eventId: eid, path, props, visitor, session, productId, req: ctx.reqInfo });
  return { event_id: eid, duplicate: false };
}

// ---------------- browser batch ----------------
function collect(req, res) {
  const ua = req.get('user-agent') || '';
  if (U.isBot(ua, cfg.ALLOW_HEADLESS)) return res.status(204).end();
  const visitor = getVisitor(req);
  if (!visitor) return res.json({ ok: false, consent: false });
  const body = req.body || {};
  const events = Array.isArray(body.events) ? body.events.slice(0, 60) : [];
  const meta = body.meta || {};
  const tcfg = S.get('tracking');
  const reqInfo = { ip: req.ip, ua, host: req.get('host') };
  let session = null, ctx = null, sessionIsNew = false;

  db.tx(() => {
    // identifiers used for server-side ad events
    const sets = [], vals = [];
    if (meta.ga_cid && /^[\d.]{5,40}$/.test(meta.ga_cid)) { sets.push('ga_cid=?'); vals.push(meta.ga_cid); }
    if (visitor.consent_marketing) {
      if (meta.fbp && /^fb\.\d\.\d+\.\d+$/.test(meta.fbp)) { sets.push('fbp=?'); vals.push(meta.fbp); }
      if (meta.fbc && /^fb\.\d\.\d+\.[\w-]+$/.test(meta.fbc)) { sets.push('fbc=?'); vals.push(meta.fbc); }
      if (meta.ttp && /^[\w.-]{5,60}$/.test(meta.ttp)) { sets.push('ttp=?'); vals.push(meta.ttp); }
    }
    if (meta.lang) { sets.push('language=?'); vals.push(String(meta.lang).slice(0, 12)); }
    if (meta.tz) { sets.push('timezone=?'); vals.push(String(meta.tz).slice(0, 40)); }
    if (sets.length) db.run(`UPDATE visitors SET ${sets.join(',')} WHERE id=?`, ...vals, visitor.id);

    for (const e of events) {
      if (!e || typeof e !== 'object') continue;
      const path = typeof e.path === 'string' ? e.path.split('?')[0].slice(0, 200) : '/';
      if (tcfg.exclude_paths.some((p) => path.startsWith(p))) continue;
      if (!session) {
        const pv = e.t === 'page_view' ? { url: String(e.url || path).slice(0, 600), referrer: String(e.ref || '').slice(0, 300), path } : { path };
        const before = req.cookies?.[SID];
        session = resolveSession(req, res, visitor, pv);
        sessionIsNew = before !== session.id;
        ctx = { visitor: db.get('SELECT * FROM visitors WHERE id=?', visitor.id), session, reqInfo: { ...reqInfo, url: pv.url } };
      }
      handle(ctx, e, path, tcfg);
    }
  });
  res.json({ ok: true, xid: xid(visitor.id), sid: session?.id || null, new_session: sessionIsNew });
}

function handle(ctx, e, path, tcfg) {
  const { visitor, session } = ctx;
  const now = Date.now();
  switch (e.t) {
    case 'page_view': {
      if (!ID_RE.test(e.pv || '')) return;
      const vp = ['d', 't', 'm'].includes(e.vp) ? e.vp : 'd';
      const r = db.run('INSERT OR IGNORE INTO pageviews(id,session_id,visitor_id,path,title,ts,last_ts,product_id,vp,doc_h) VALUES(?,?,?,?,?,?,?,?,?,?)',
        e.pv, session.id, visitor.id, path, String(e.title || '').slice(0, 160), now, now, e.product_id ? String(e.product_id).slice(0, 60) : null, vp, +e.doc_h || null);
      if (!r.changes) return;
      db.run('UPDATE sessions SET pageviews=pageviews+1, exit_path=?, last_activity=? WHERE id=?', path, now, session.id);
      db.run('UPDATE visitors SET pageviews=pageviews+1, last_seen=? WHERE id=?', now, visitor.id);
      session.pageviews++;
      recordEvent(ctx, { name: 'page_view', eventId: e.id, path, productId: e.product_id, props: { title: String(e.title || '').slice(0, 120) } });
      break;
    }
    case 'hb': { // heartbeat / page exit: active time + scroll
      if (!ID_RE.test(e.pv || '')) return;
      const pv = db.get('SELECT * FROM pageviews WHERE id=? AND session_id=?', e.pv, session.id);
      if (!pv) return;
      const d = Math.max(0, Math.min(+e.active || 0, 20000)); // plausibility cap per beat
      const scroll = Math.max(pv.max_scroll, Math.min(100, Math.round(+e.scroll || 0)));
      db.run('UPDATE pageviews SET active_ms=active_ms+?, max_scroll=?, last_ts=?, doc_h=COALESCE(?,doc_h) WHERE id=?', d, scroll, now, +e.doc_h || null, pv.id);
      db.run('UPDATE sessions SET active_ms=active_ms+?, last_activity=?, exit_path=? WHERE id=?', d, now, pv.path, session.id);
      db.run('UPDATE visitors SET total_active_ms=total_active_ms+?, last_seen=? WHERE id=?', d, now, visitor.id);
      const s2 = db.get('SELECT active_ms, pageviews, converted, engaged FROM sessions WHERE id=?', session.id);
      if (!s2.engaged && (s2.active_ms >= tcfg_engaged() || s2.pageviews >= 2 || s2.converted)) db.run('UPDATE sessions SET engaged=1 WHERE id=?', session.id);
      if (pv.product_id) {
        if (pv.active_ms < 30000 && pv.active_ms + d >= 30000) scoring.apply(owners(visitor), 'long_view', { productId: pv.product_id });
        if (pv.max_scroll < 75 && scroll >= 75) scoring.apply(owners(visitor), 'scroll_75', { productId: pv.product_id });
      }
      break;
    }
    case 'click': {
      const x = +e.x, y = +e.y;
      if (!(x >= 0 && x <= 100) || !(y >= 0 && y < 100000)) return;
      const label = cleanLabel(e.label);
      const seen = ID_RE.test(e.pv || '') && db.get('SELECT path FROM pageviews WHERE id=? AND session_id=?', e.pv, session.id);
      if (seen) path = seen.path; // a click belongs to the page it was made on
      db.run('INSERT INTO clicks(ts,session_id,pageview_id,path,vp,x_pct,y_px,doc_h,selector,label,rage) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
        now, session.id, ID_RE.test(e.pv || '') ? e.pv : null, path, ['d', 't', 'm'].includes(e.vp) ? e.vp : 'd', x, Math.round(y), +e.doc_h || null, String(e.sel || '').slice(0, 120), label, e.rage ? 1 : 0);
      db.run('UPDATE sessions SET clicks=clicks+1, last_activity=? WHERE id=?', now, session.id);
      if (ID_RE.test(e.pv || '')) db.run('UPDATE pageviews SET clicks=clicks+1 WHERE id=?', e.pv);
      break;
    }
    case 'attn': { // engagement heat: milliseconds the viewport spent over each 5% band of the page
      const day = new Date().toISOString().slice(0, 10), vp = ['d', 't', 'm'].includes(e.vp) ? e.vp : 'd';
      for (const [band, ms] of Object.entries(e.b || {})) {
        const bi = +band, m = Math.max(0, Math.min(+ms || 0, 30000));
        if (!(bi >= 0 && bi < 20) || !m) continue;
        db.run('INSERT INTO attention(day,path,vp,band,ms) VALUES(?,?,?,?,?) ON CONFLICT(day,path,vp,band) DO UPDATE SET ms=ms+excluded.ms', day, path, vp, bi, m);
      }
      break;
    }
    case 'ev': {
      if (!CLIENT_EVENTS.has(e.name)) return;
      const props = {};
      if (e.props && typeof e.props === 'object') for (const k of ['product_id', 'name', 'price', 'category', 'brand', 'family', 'list', 'position', 'items']) if (e.props[k] !== undefined) props[k] = e.props[k];
      recordEvent(ctx, { name: e.name, eventId: e.id, path, productId: e.props?.product_id ? String(e.props.product_id).slice(0, 60) : null, props });
      break;
    }
  }
}
// Clicks used to be saved without their page, so all of them counted for "/". Put each one back on its own page.
const fixClickPages = () => db.run("UPDATE clicks SET path=(SELECT p.path FROM pageviews p WHERE p.id=clicks.pageview_id) WHERE path='/' AND pageview_id IN (SELECT id FROM pageviews WHERE path<>'/')").changes;
const tcfg_engaged = () => S.get('tracking').engaged_min_sec * 1000;
const owners = (v) => { const o = [['v', v.id]]; if (v.customer_id && v.consent_personalisation) o.push(['c', v.customer_id]); return o; };
// Click labels: short visible text only; drop anything that looks like an email / number sequence (possible personal data)
function cleanLabel(l) {
  if (!l) return null;
  l = String(l).replace(/\s+/g, ' ').trim().slice(0, 40);
  if (/@|\d{5,}/.test(l)) return null;
  return l;
}

// ---------------- server-authoritative events (used by the store API) ----------------
function serverEvent(req, res, name, { productId, props, eventId, path } = {}) {
  const eid = eventId || C.uuid();
  const visitor = getVisitor(req);
  if (!visitor || U.isBot(req.get('user-agent') || '', cfg.ALLOW_HEADLESS)) return { event_id: eid, recorded: false };
  const session = resolveSession(req, res, visitor, { path: path || '/' });
  const fresh = db.get('SELECT * FROM visitors WHERE id=?', visitor.id);
  const ctx = { visitor: fresh, session, reqInfo: { ip: req.ip, ua: req.get('user-agent') || '', host: req.get('host'), url: null } };
  const r = recordEvent(ctx, { name, eventId: eid, path: path || req.get('x-pa-path') || null, productId, props, origin: 'server' });
  return { event_id: r.event_id, recorded: !r.duplicate, visitor: fresh, session };
}

// Session context for orders (attribution snapshot) — only when the visitor consented to analytics.
function attributionFor(req) {
  const visitor = getVisitor(req);
  if (!visitor) return null;
  const sid = req.cookies?.[SID];
  const cur = sid && ID_RE.test(sid) ? db.get('SELECT * FROM sessions WHERE id=? AND visitor_id=?', sid, visitor.id) : null;
  const first = db.get('SELECT source, medium, campaign, channel FROM sessions WHERE visitor_id=? ORDER BY started_at ASC LIMIT 1', visitor.id);
  const win = Date.now() - S.get('integrations').attribution_window_days * 86400000;
  const lnd = db.get(`SELECT source, medium, campaign, channel FROM sessions WHERE visitor_id=? AND started_at>=? AND channel<>'Direct' ORDER BY started_at DESC LIMIT 1`, visitor.id, win);
  const lt = cur ? { source: cur.source, medium: cur.medium, campaign: cur.campaign, channel: cur.channel } : null;
  return { visitor, session: cur, first, last: lt, lastNonDirect: lnd || lt };
}

// Visitors can delete everything we hold on them ("forget me" for anonymous browsing)
function forgetVisitor(visitorId) {
  db.tx(() => {
    for (const sql of [
      'DELETE FROM clicks WHERE session_id IN (SELECT id FROM sessions WHERE visitor_id=?)',
      'DELETE FROM recording_chunks WHERE recording_id IN (SELECT id FROM recordings WHERE visitor_id=?)',
      'DELETE FROM recordings WHERE visitor_id=?', 'DELETE FROM pageviews WHERE visitor_id=?', 'DELETE FROM events WHERE visitor_id=?',
      'DELETE FROM search_queries WHERE visitor_id=?', 'DELETE FROM sessions WHERE visitor_id=?', 'DELETE FROM integration_queue WHERE json_extract(payload, \'$.visitor_id\')=?',
      'DELETE FROM identity_links WHERE visitor_id=?',
    ]) db.run(sql, visitorId);
    db.run("DELETE FROM affinities WHERE owner_type='v' AND owner_id=?", visitorId);
    db.run("DELETE FROM interest WHERE owner_type='v' AND owner_id=?", visitorId);
    db.run("DELETE FROM segment_members WHERE person_type='v' AND person_id=?", visitorId);
    db.run('UPDATE orders SET visitor_id=NULL, session_id=NULL WHERE visitor_id=?', visitorId);
    db.run('UPDATE carts SET visitor_id=NULL WHERE visitor_id=?', visitorId);
    db.run('DELETE FROM visitors WHERE id=?', visitorId);
  });
}

module.exports = { fixClickPages, VID, SID, getVisitor, recordConsent, collect, serverEvent, recordEvent, resolveSession, attributionFor, forgetVisitor, xid, cookieBase };
