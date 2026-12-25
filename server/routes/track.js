'use strict';
const express = require('express');
const zlib = require('zlib');
const db = require('../db');
const S = require('../services/settings');
const T = require('../services/tracking');
const U = require('../services/util');
const cfg = require('../config');

const r = express.Router();
const parseJson = express.json({ limit: '300kb', type: ['application/json', 'text/plain'] }); // sendBeacon posts text/plain
const limit = U.rateLimit({ windowMs: 60000, max: 600 });
const ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

r.get('/config', (req, res) => { res.set('Cache-Control', 'public, max-age=60'); res.json(S.publicConfig()); });

r.post('/consent', limit, parseJson, (req, res) => res.json(T.recordConsent(req, res, req.body, req.body?.source || 'banner')));
r.post('/collect', limit, parseJson, T.collect);

// Visitor-initiated deletion of anonymous analytics data
r.post('/forget', limit, parseJson, (req, res) => {
  const id = req.cookies?.[T.VID];
  if (id && ID_RE.test(id)) T.forgetVisitor(id);
  res.clearCookie(T.VID, T.cookieBase()); res.clearCookie(T.SID, T.cookieBase());
  res.json({ ok: true });
});

// ---- Session recordings (rrweb). Requires the separate "recording" consent. Inputs are masked in the browser;
// we enforce it again here by blanking any input event text, and recording is switched off on sensitive paths by the SDK.
const rec = express.Router();
rec.post('/', U.rateLimit({ windowMs: 60000, max: 120 }), express.json({ limit: '1mb', type: ['application/json', 'text/plain'] }), (req, res) => {
  const t = S.get('tracking');
  if (!t.recording_enabled) return res.status(204).end();
  if (U.isBot(req.get('user-agent') || '', cfg.ALLOW_HEADLESS)) return res.status(204).end();
  const v = T.getVisitor(req);
  if (!v || !v.consent_recording) return res.json({ ok: false, consent: false });
  const { rid, seq, events, path } = req.body || {};
  if (!ID_RE.test(rid || '') || !Number.isInteger(seq) || !Array.isArray(events) || !events.length || events.length > 2000) return res.status(400).json({ error: 'bad request' });
  const sid = req.cookies?.[T.SID];
  const sess = sid && ID_RE.test(sid) ? db.get('SELECT id, device_type FROM sessions WHERE id=? AND visitor_id=?', sid, v.id) : null;
  if (!sess) return res.json({ ok: false });
  for (const e of events) {
    if (e?.type === 3 && e.data?.source === 5) { // rrweb "Input" mutation: never store typed text
      if (typeof e.data.text === 'string') e.data.text = '*'.repeat(Math.min(e.data.text.length, 12));
      delete e.data.userTriggered;
    }
  }
  const gz = zlib.gzipSync(JSON.stringify(events));
  let row = db.get('SELECT * FROM recordings WHERE id=?', rid);
  if (row && row.visitor_id !== v.id) return res.status(403).json({ error: 'forbidden' });
  if (row && row.bytes > 15 * 1024 * 1024) return res.json({ ok: false, full: true }); // per-recording cap
  db.tx(() => {
    if (!row) db.run('INSERT INTO recordings(id,session_id,visitor_id,started_at,last_chunk_at,first_path,device_type) VALUES(?,?,?,?,?,?,?)', rid, sess.id, v.id, Date.now(), Date.now(), String(path || '').split('?')[0].slice(0, 200), sess.device_type);
    db.run('INSERT OR IGNORE INTO recording_chunks(recording_id,seq,data,ts) VALUES(?,?,?,?)', rid, seq, gz, Date.now());
    db.run('UPDATE recordings SET events=events+?, bytes=bytes+?, last_chunk_at=? WHERE id=?', events.length, gz.length, Date.now(), rid);
  });
  res.json({ ok: true });
});

module.exports = { router: r, recordings: rec };
