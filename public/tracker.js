/*! Ceylon Dusk first-party analytics SDK
 *  - Nothing optional runs before the visitor chooses (GPC respected, "reject all" is as prominent as "accept all").
 *  - Anonymous visitor / session ids are issued by OUR server as first-party cookies, never derived from fingerprinting.
 *  - Third-party pixels (GA4/GTM/Ads/Meta/TikTok/Clarity) are only loaded for the categories the visitor accepted.
 *  - Session recording (rrweb) needs its own consent; every input is masked; [data-pa-block] / .pa-block are never recorded.
 */
(function () {
  'use strict';
  if (window.PA) return;
  if (window.top !== window.self) { window.PA = { ready: true, consent: function () { return null; }, onReady: function () { }, openPreferences: function () { }, pixel: function () { }, track: function () { return null; }, viewItem: function () { }, event: function () { }, pageview: function () { } }; return; } // never track inside frames (e.g. the admin heatmap preview)
  var API = (document.currentScript && document.currentScript.getAttribute('data-api')) || '';
  var CK = 'pa_consent', VERSION = 2;
  var cfg = null, consent = null, started = false, listeners = [];
  var state = { pv: null, path: null, active: 0, sentActive: 0, maxScroll: 0, lastInput: Date.now(), queue: [], attn: {}, clicks: 0, xid: null, sid: null, lastClicks: [] };

  function uuid() { return (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : 'id' + Math.random().toString(36).slice(2) + Date.now().toString(36); }
  function getCookie(n) { var m = document.cookie.match(new RegExp('(?:^|; )' + n + '=([^;]*)')); return m ? decodeURIComponent(m[1]) : null; }
  function setCookie(n, v, days) { document.cookie = n + '=' + encodeURIComponent(v) + '; Path=/; Max-Age=' + days * 86400 + '; SameSite=Lax' + (location.protocol === 'https:' ? '; Secure' : ''); }
  function post(url, body, beacon) {
    var data = JSON.stringify(body);
    if (beacon && navigator.sendBeacon) { try { return navigator.sendBeacon(API + url, new Blob([data], { type: 'text/plain' })); } catch (e) { /* fall through */ } }
    return fetch(API + url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: data, credentials: 'include', keepalive: data.length < 60000 }).then(function (r) { return r.json().catch(function () { return {}; }); }).catch(function () { return {}; });
  }
  function vp() { var w = window.innerWidth; return w < 768 ? 'm' : w < 1024 ? 't' : 'd'; }
  function docH() { return Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0); }
  function docW() { return Math.max(document.documentElement.scrollWidth, window.innerWidth); }
  function pagePath() { var m = document.querySelector('meta[name="pa-path"]'); return (m && m.content) || location.pathname; }
  function productId() { var m = document.querySelector('meta[name="pa-product"]'); return m ? m.content : null; }
  function excluded(list) { var p = location.pathname; return (list || []).some(function (x) { return p === x || p.indexOf(x + '/') === 0; }); }
  function readConsent() { try { var c = JSON.parse(getCookie(CK)); return c && c.v === VERSION && c.pv === cfg.consent.policy_version ? c : null; } catch (e) { return null; } }
  function gpc() { return navigator.globalPrivacyControl === true; }

  // ---------------------------------------------------------------- consent UI
  var CSS = '#pa-consent{position:fixed;z-index:2147483000;left:16px;bottom:16px;max-width:430px;background:#FFFCF7;color:#23211C;border:1px solid #DCCDB7;border-radius:0;box-shadow:0 10px 40px rgba(0,0,0,.18);padding:18px;font:14px/1.45 "Inter Tight",Inter,system-ui,sans-serif}' +
    '#pa-consent h2{font-size:16px;margin:0 0 6px}#pa-consent p{margin:0 0 12px;color:#4B463F}#pa-consent .pa-row{display:flex;gap:8px;flex-wrap:wrap}' +
    '#pa-consent button{flex:1;min-width:110px;padding:10px 12px;border-radius:0;border:1px solid #23211C;background:#fff;color:#23211C;font:600 14px "Inter Tight",Inter,system-ui,sans-serif;cursor:pointer}' +
    '#pa-consent button.pa-primary{background:#5F452B;border-color:#5F452B;color:#fff}#pa-consent button.pa-teal{background:#23211C;border-color:#23211C}#pa-consent button:focus-visible{outline:3px solid #C3AE93;outline-offset:2px}' +
    '#pa-consent .pa-opt{display:flex;gap:10px;align-items:flex-start;padding:8px 0;border-top:1px solid #E6DBCA}#pa-consent .pa-opt input{margin-top:3px;width:18px;height:18px}' +
    '#pa-consent .pa-opt b{display:block}#pa-consent .pa-opt span{color:#4B463F;font-size:13px}#pa-consent a{color:#23211C}#pa-consent .pa-note{font-size:12px;color:#4B463F;margin-top:8px}';
  var CATS = [
    ['analytics', 'Analytics', 'Anonymous first-party statistics: pages, time on site, clicks, scroll depth, where visitors come from. Also Google Analytics if enabled.'],
    ['recording', 'Session recordings', 'Replays of how you use the site to find usability problems. All typed text is masked; payment and account pages are never recorded.'],
    ['marketing', 'Marketing & ads', 'Meta, TikTok and Google Ads pixels and server-side conversion signals so our ads are measured and relevant.'],
    ['personalisation', 'Personalisation & profile', 'Recommend perfumes based on what you view, and link your browsing to your customer profile if you sign in, enquire or buy.']
  ];
  function closePanel() { var e = document.getElementById('pa-consent'); if (e) e.remove(); }
  function showBanner(detail) {
    closePanel();
    var cur = consent || { analytics: false, recording: false, marketing: false, personalisation: false };
    var box = document.createElement('div');
    box.id = 'pa-consent'; box.className = 'pa-block'; box.setAttribute('data-pa-block', ''); box.setAttribute('role', 'dialog'); box.setAttribute('aria-labelledby', 'pa-t');
    var html = '<style>' + CSS + '</style><h2 id="pa-t">' + esc(cfg.consent.banner_title) + '</h2><p>' + esc(cfg.consent.banner_text) + '</p>';
    if (detail) {
      CATS.forEach(function (c) {
        var disabled = c[0] === 'marketing' && gpc();
        html += '<label class="pa-opt"><input type="checkbox" data-cat="' + c[0] + '"' + (cur[c[0]] && !disabled ? ' checked' : '') + (disabled ? ' disabled' : '') + '><div><b>' + c[1] + (disabled ? ' (off: Global Privacy Control detected)' : '') + '</b><span>' + c[2] + '</span></div></label>';
      });
      html += '<div class="pa-opt"><input type="checkbox" checked disabled><div><b>Strictly necessary</b><span>Basket, sign-in and remembering this choice. Always on.</span></div></div>';
      html += '<div class="pa-row" style="margin-top:10px"><button data-act="save" class="pa-primary">Save choices</button><button data-act="reject" class="pa-primary pa-teal">Reject all</button></div>';
      if (consent) html += '<div class="pa-row" style="margin-top:8px"><button data-act="forget">Delete my analytics data</button></div>';
    } else {
      html += '<div class="pa-row"><button data-act="reject" class="pa-primary pa-teal">Reject all</button><button data-act="detail">Choose</button><button data-act="accept" class="pa-primary">Accept all</button></div>';
    }
    html += '<div class="pa-note">You can change this at any time from “Privacy settings” in the footer.</div>';
    box.innerHTML = html;
    box.addEventListener('click', function (e) {
      var a = e.target.getAttribute && e.target.getAttribute('data-act'); if (!a) return;
      if (a === 'detail') return showBanner(true);
      if (a === 'accept') return decide({ analytics: true, recording: true, marketing: true, personalisation: true });
      if (a === 'reject') return decide({ analytics: false, recording: false, marketing: false, personalisation: false });
      if (a === 'forget') { post('/api/t/forget', {}).then(function () { decide({ analytics: false, recording: false, marketing: false, personalisation: false }); }); return; }
      if (a === 'save') { var v = {}; box.querySelectorAll('input[data-cat]').forEach(function (i) { v[i.getAttribute('data-cat')] = i.checked && !i.disabled; }); decide(v); }
    });
    document.body.appendChild(box);
    var f = box.querySelector('button'); if (f) f.focus();
  }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  function decide(choice) {
    var prev = consent;
    choice.marketing = choice.marketing && !gpc();
    if (!choice.analytics) { choice.recording = false; choice.personalisation = false; }
    var id = (prev && prev.id) || getCookie('pa_cid') || uuid();
    post('/api/t/consent', { consent_id: id, analytics: choice.analytics, recording: choice.recording, marketing: choice.marketing, personalisation: choice.personalisation, gpc: gpc(), source: prev ? 'preferences' : 'banner' }).then(function (r) {
      var c = { id: r.consent_id || id, v: VERSION, pv: cfg.consent.policy_version, analytics: !!r.analytics, recording: !!r.recording, marketing: !!r.marketing, personalisation: !!r.personalisation, t: Date.now() };
      setCookie(CK, JSON.stringify(c), 365); setCookie('pa_cid', c.id, 365);
      var downgraded = prev && ((prev.analytics && !c.analytics) || (prev.recording && !c.recording) || (prev.marketing && !c.marketing) || (prev.personalisation && !c.personalisation));
      consent = c; closePanel();
      if (downgraded) { location.reload(); return; }  // unload any scripts of withdrawn categories
      applyConsent(); listeners.forEach(function (fn) { try { fn(c); } catch (e) { } });
    });
  }

  // ---------------------------------------------------------------- third-party loaders (consent gated)
  var loaded = {};
  function loadScript(src, attrs) { var s = document.createElement('script'); s.async = true; s.src = src; for (var k in attrs || {}) s.setAttribute(k, attrs[k]); document.head.appendChild(s); return s; }
  function gconsent() {
    window.dataLayer = window.dataLayer || []; window.gtag = window.gtag || function () { window.dataLayer.push(arguments); };
    if (!loaded.gdefault) { gtag('consent', 'default', { ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied', analytics_storage: 'denied', wait_for_update: 500 }); loaded.gdefault = 1; }
    gtag('consent', 'update', { analytics_storage: consent.analytics ? 'granted' : 'denied', ad_storage: consent.marketing ? 'granted' : 'denied', ad_user_data: consent.marketing ? 'granted' : 'denied', ad_personalization: consent.marketing ? 'granted' : 'denied' });
  }
  function loadPixels() {
    var i = cfg.integrations, c = consent;
    if ((c.analytics || c.marketing) && (i.gtm_id || i.ga4_id || i.google_ads_id)) {
      gconsent();
      if (i.gtm_id && !loaded.gtm) { loaded.gtm = 1; window.dataLayer.push({ 'gtm.start': Date.now(), event: 'gtm.js' }); loadScript('https://www.googletagmanager.com/gtm.js?id=' + encodeURIComponent(i.gtm_id)); }
      var gtagIds = []; if (i.ga4_id && (!i.gtm_id || i.ga4_load_directly) && c.analytics) gtagIds.push(i.ga4_id); if (i.google_ads_id && c.marketing) gtagIds.push(i.google_ads_id);
      if (gtagIds.length && !loaded.gtag) {
        loaded.gtag = 1; loadScript('https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(gtagIds[0])); gtag('js', new Date());
      }
      gtagIds.forEach(function (id) { if (!loaded['cfg' + id]) { loaded['cfg' + id] = 1; gtag('config', id, id.indexOf('AW-') === 0 ? { allow_enhanced_conversions: !!i.google_ads_enhanced } : { send_page_view: true }); } });
    }
    if (c.marketing && i.meta_pixel_id && !loaded.fbq) {
      loaded.fbq = 1;
      (function (f, b, e, v, n, t, s) { if (f.fbq) return; n = f.fbq = function () { n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments); }; if (!f._fbq) f._fbq = n; n.push = n; n.loaded = !0; n.version = '2.0'; n.queue = []; t = b.createElement(e); t.async = !0; t.src = v; s = b.getElementsByTagName(e)[0]; s.parentNode.insertBefore(t, s); })(window, document, 'script', 'https://connect.facebook.net/en_US/fbevents.js');
      fbq('init', i.meta_pixel_id); fbq('track', 'PageView', {}, { eventID: state.pvEventId || uuid() });
    }
    if (c.marketing && i.tiktok_pixel_id && !loaded.ttq) {
      loaded.ttq = 1;
      (function (w, d, t) { w.TiktokAnalyticsObject = t; var ttq = w[t] = w[t] || []; ttq.methods = ['page', 'track', 'identify', 'instances', 'debug', 'on', 'off', 'once', 'ready', 'alias', 'group', 'enableCookie', 'disableCookie']; ttq.setAndDefer = function (t, e) { t[e] = function () { t.push([e].concat(Array.prototype.slice.call(arguments, 0))); }; }; for (var i2 = 0; i2 < ttq.methods.length; i2++) ttq.setAndDefer(ttq, ttq.methods[i2]); ttq.load = function (e) { var n = 'https://analytics.tiktok.com/i18n/pixel/events.js'; ttq._i = ttq._i || {}; ttq._i[e] = []; ttq._t = ttq._t || {}; ttq._t[e] = +new Date(); ttq._o = ttq._o || {}; var o = document.createElement('script'); o.type = 'text/javascript'; o.async = !0; o.src = n + '?sdkid=' + e + '&lib=' + t; var a = document.getElementsByTagName('script')[0]; a.parentNode.insertBefore(o, a); }; ttq.load(i.tiktok_pixel_id); ttq.page(); })(window, document, 'ttq');
    }
    if (c.recording && i.clarity_id && !loaded.clarity) {   // Clarity records sessions => needs the recording consent
      loaded.clarity = 1;
      (function (c2, l, a, r, i2, t, y) { c2[a] = c2[a] || function () { (c2[a].q = c2[a].q || []).push(arguments); }; t = l.createElement(r); t.async = 1; t.src = 'https://www.clarity.ms/tag/' + i2; y = l.getElementsByTagName(r)[0]; y.parentNode.insertBefore(t, y); })(window, document, 'clarity', 'script', i.clarity_id);
      try { window.clarity('consent'); } catch (e) { }
    }
  }

  // Browser-side conversion signals. `eventId` MUST equal the id the server used for the server-side (CAPI / Measurement Protocol) copy.
  var GA4 = { view_item: 'view_item', add_to_cart: 'add_to_cart', remove_from_cart: 'remove_from_cart', add_to_wishlist: 'add_to_wishlist', begin_checkout: 'begin_checkout', purchase: 'purchase', search: 'search', sign_up: 'sign_up', generate_lead: 'generate_lead' };
  var META = { view_item: 'ViewContent', add_to_cart: 'AddToCart', add_to_wishlist: 'AddToWishlist', begin_checkout: 'InitiateCheckout', purchase: 'Purchase', search: 'Search', sign_up: 'CompleteRegistration', generate_lead: 'Lead' };
  var TT = { view_item: 'ViewContent', add_to_cart: 'AddToCart', add_to_wishlist: 'AddToWishlist', begin_checkout: 'InitiateCheckout', purchase: 'CompletePayment', search: 'Search', sign_up: 'CompleteRegistration', generate_lead: 'SubmitForm' };
  function pixel(name, d, eventId) {
    if (!consent || !cfg) return; d = d || {}; var i = cfg.integrations, items = d.items || [];
    var ga = { currency: d.currency, value: d.value, items: items.map(function (x) { return { item_id: x.id, item_name: x.name, price: x.price, quantity: x.quantity || 1, item_category: x.category, item_brand: x.brand }; }) };
    if (d.transaction_id) ga.transaction_id = d.transaction_id; if (d.query) ga.search_term = d.query;
    if (consent.analytics && GA4[name]) {
      if (i.gtm_id) { window.dataLayer = window.dataLayer || []; window.dataLayer.push({ ecommerce: null }); window.dataLayer.push({ event: GA4[name], event_id: eventId, ecommerce: ga, transaction_id: d.transaction_id }); }
      else if (i.ga4_id && window.gtag) gtag('event', GA4[name], ga);
    }
    if (!consent.marketing) return;
    if (name === 'purchase' && i.google_ads_id && i.google_ads_purchase_label && window.gtag) {
      if (i.google_ads_enhanced && d.user && d.user.em) gtag('set', 'user_data', { sha256_email_address: d.user.em, sha256_phone_number: d.user.ph });
      gtag('event', 'conversion', { send_to: i.google_ads_id + '/' + i.google_ads_purchase_label, value: d.value, currency: d.currency, transaction_id: d.transaction_id });
    }
    if (window.fbq && META[name]) { var cd = { currency: d.currency, value: d.value, content_type: 'product', content_ids: items.map(function (x) { return x.id; }), contents: items.map(function (x) { return { id: x.id, quantity: x.quantity || 1, item_price: x.price }; }) }; if (d.query) cd.search_string = d.query; fbq('track', META[name], cd, { eventID: eventId }); }
    if (window.ttq && TT[name]) window.ttq.track(TT[name], { content_type: 'product', currency: d.currency, value: d.value, contents: items.map(function (x) { return { content_id: x.id, quantity: x.quantity || 1, price: x.price }; }), query: d.query }, { event_id: eventId });
  }

  // ---------------------------------------------------------------- first-party analytics
  function allowedParams() { var out = new URLSearchParams(), q = new URLSearchParams(location.search); ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'gclid', 'fbclid', 'ttclid', 'msclkid'].forEach(function (k) { if (q.get(k)) out.set(k, q.get(k)); }); var s = out.toString(); return s ? '?' + s : ''; }
  function queue(ev) { state.queue.push(ev); if (state.queue.length >= 20) flush(); }
  function metaIds() { return { ga_cid: (function () { var m = (getCookie('_ga') || '').match(/GA\d\.\d\.(\d+\.\d+)/); return m ? m[1] : null; })(), fbp: getCookie('_fbp'), fbc: getCookie('_fbc'), ttp: getCookie('_ttp'), lang: navigator.language, tz: (Intl.DateTimeFormat().resolvedOptions() || {}).timeZone }; }
  function flush(beacon) {
    if (!consent || !consent.analytics || !state.queue.length) return;
    var events = state.queue.splice(0, 50);
    var p = post('/api/t/collect', { events: events, meta: metaIds() }, beacon);
    if (p && p.then) p.then(function (r) { if (r && r.ok) { state.xid = r.xid; if (r.sid && r.sid !== state.sid) { state.sid = r.sid; startRecording(); } } });
  }
  function beat(final) {
    var delta = state.active - state.sentActive; state.sentActive = state.active;
    if (delta > 0 || final) queue({ t: 'hb', pv: state.pv, active: delta, scroll: Math.round(state.maxScroll), doc_h: docH() });
    var b = state.attn; state.attn = {}; if (Object.keys(b).length) queue({ t: 'attn', path: state.path, vp: vp(), b: b });
  }
  function scrollPct() { var h = docH(); return h ? Math.min(100, ((window.scrollY + window.innerHeight) / h) * 100) : 0; }

  function startAnalytics() {
    if (started) return; started = true;
    if (cfg.tracking.exclude_paths.some(function (p) { return location.pathname.indexOf(p) === 0; })) return;
    newPageview();
    var touch = function () { state.lastInput = Date.now(); };
    ['mousemove', 'keydown', 'touchstart', 'wheel'].forEach(function (e) { window.addEventListener(e, touch, { passive: true }); });
    window.addEventListener('scroll', function () { touch(); var s = scrollPct(); if (s > state.maxScroll) state.maxScroll = s; }, { passive: true });
    document.addEventListener('click', onClick, true);
    setInterval(tick, 1000);
    setInterval(function () { beat(false); flush(false); }, 10000);
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') { beat(true); flush(true); flushRec(true); } });
    window.addEventListener('pagehide', function () { beat(true); flush(true); flushRec(true); });
  }
  function newPageview() {
    state.pv = uuid(); state.path = pagePath(); state.active = state.sentActive = 0; state.maxScroll = scrollPct(); state.clicks = 0; state.pvEventId = uuid();
    queue({ t: 'page_view', id: state.pvEventId, pv: state.pv, path: state.path, url: location.pathname + allowedParams(), ref: document.referrer, title: document.title.slice(0, 160), vp: vp(), doc_h: docH(), product_id: productId() });
    flush(false);
  }
  function tick() {
    if (document.visibilityState !== 'visible' || Date.now() - state.lastInput > cfg.tracking.idle_cutoff_sec * 1000) return;
    state.active += 1000;
    var h = docH(), mid = window.scrollY + window.innerHeight / 2, band = Math.max(0, Math.min(19, Math.floor((mid / h) * 20)));
    state.attn[band] = (state.attn[band] || 0) + 1000;
  }
  function cssPath(el) {
    if (!el || el.nodeType !== 1) return '';
    var id = el.getAttribute('data-pa-id'); if (id) return '[pa:' + id + ']';
    var parts = [], n = 0;
    while (el && el.nodeType === 1 && n < 3 && el !== document.body) {
      var s = el.tagName.toLowerCase(); if (el.id && !/\d{4,}/.test(el.id)) { parts.unshift(s + '#' + el.id); break; }
      var cls = (el.getAttribute('class') || '').split(/\s+/).filter(function (c) { return c && !/^(is-|js-|pa-)/.test(c) && !/\d{3,}/.test(c); }).slice(0, 2); if (cls.length) s += '.' + cls.join('.');
      parts.unshift(s); el = el.parentElement; n++;
    }
    return parts.join('>').slice(0, 120);
  }
  function labelOf(el) {
    var t = el.closest && el.closest('a,button,[role=button],summary,label'); if (!t || t.closest('[data-pa-mask],[data-pa-block]')) return null;
    if (/^(input|textarea|select)$/i.test(el.tagName) || el.isContentEditable) return null;
    return (t.getAttribute('aria-label') || t.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40) || null;
  }
  function onClick(e) {
    if (!consent || !consent.analytics || state.clicks >= 150) return;
    var el = e.target; if (!el || !el.closest || el.closest('#pa-consent,[data-pa-block],.pa-block')) return;
    var now = Date.now(), x = e.pageX, y = e.pageY;
    state.lastClicks = state.lastClicks.filter(function (c) { return now - c.t < 700; }); state.lastClicks.push({ t: now, x: x, y: y });
    var rage = state.lastClicks.filter(function (c) { return Math.abs(c.x - x) < 30 && Math.abs(c.y - y) < 30; }).length >= 3;
    state.clicks++;
    queue({ t: 'click', pv: state.pv, path: state.path, x: +((x / docW()) * 100).toFixed(2), y: Math.round(y), doc_h: docH(), vp: vp(), sel: cssPath(el), label: labelOf(el), rage: rage ? 1 : 0 });
  }

  // ---------------------------------------------------------------- session recording (rrweb)
  var rec = { stop: null, buf: [], seq: 0, base: Math.floor((performance.timeOrigin || Date.now()) / 1000) * 1000, timer: null, rid: null };
  function startRecording() {
    if (!consent || !consent.recording || !cfg.tracking.recording_enabled || !state.sid) return;
    if (rec.stop || rec.loading || excluded(cfg.tracking.recording_excluded_paths)) return;
    var keyed = sessionStorage.getItem('pa_rec_sample'); if (keyed === null) { keyed = Math.random() < cfg.tracking.recording_sample_rate ? '1' : '0'; sessionStorage.setItem('pa_rec_sample', keyed); }
    if (keyed !== '1') return;
    rec.loading = true; rec.rid = state.sid;
    var s = document.createElement('script'); s.src = API + '/vendor/rrweb.min.js'; s.onload = function () {
      rec.loading = false;
      rec.stop = window.rrweb.record({
        emit: function (e) { rec.buf.push(e); if (rec.buf.length >= 150) flushRec(false); },
        maskAllInputs: true,                                   // every <input>/<textarea>/<select> value is replaced by ***
        maskInputOptions: { password: true, email: true, tel: true, text: true, search: true, number: true, textarea: true, select: true },
        maskTextSelector: '[data-pa-mask], .pa-mask',          // personal text rendered on the page (names, emails, addresses)
        blockClass: 'pa-block', blockSelector: '[data-pa-block], iframe, #pa-consent',  // not captured at all (payment areas, embeds, this banner)
        ignoreClass: 'pa-ignore', inlineStylesheet: true, recordCanvas: false, collectFonts: false,
        sampling: { mousemove: 80, scroll: 200, input: 'last' }
      });
      rec.timer = setInterval(function () { flushRec(false); }, 5000);
    };
    s.onerror = function () { rec.loading = false; };
    document.head.appendChild(s);
  }
  function flushRec(beacon) {
    if (!rec.buf.length || !rec.rid) return;
    var events = rec.buf.splice(0, rec.buf.length);
    post('/api/t/recording', { rid: rec.rid, seq: rec.base + rec.seq++, events: events, path: state.path }, beacon);
  }

  // ---------------------------------------------------------------- bootstrap
  function applyConsent() {
    if (!consent) return;
    if (consent.analytics) { startAnalytics(); startRecording(); }
    loadPixels();
  }
  function init() {
    fetch(API + '/api/t/config', { credentials: 'include' }).then(function (r) { return r.json(); }).then(function (c) {
      cfg = c; consent = readConsent();
      if (!consent) { if (document.body) showBanner(false); else document.addEventListener('DOMContentLoaded', function () { showBanner(false); }); }
      else { applyConsent(); }
      window.PA.ready = true; listeners.forEach(function (fn) { fn(consent); });
    }).catch(function () { /* analytics must never break the shop */ });
  }

  window.PA = {
    ready: false,
    consent: function () { return consent; },
    onReady: function (fn) { if (window.PA.ready) fn(consent); else listeners.push(fn); },
    openPreferences: function () { if (cfg) showBanner(true); },
    pixel: pixel,
    // browser-originated events (the backend only accepts a short allow-list; business events come from the server)
    track: function (name, props, eventId) { if (!consent || !consent.analytics) return null; var id = eventId || uuid(); queue({ t: 'ev', id: id, name: name, path: state.path || pagePath(), props: props }); return id; },
    viewItem: function (ev) { // product page: first-party event + browser pixels with one shared id
      var it = (ev.items || [])[0]; if (!it) return;
      var id = this.track('view_item', { product_id: it.id, name: it.name, price: it.price, category: it.category, brand: it.brand });
      pixel('view_item', ev, id || uuid());
    },
    event: function (ev) { if (ev && ev.id) pixel(ev.name, ev, ev.id); },   // server-confirmed events (add_to_cart, purchase…)
    pageview: function () { if (started) { beat(true); flush(false); newPageview(); } }
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
