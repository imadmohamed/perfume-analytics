'use strict';
// Tells search engines that take part in IndexNow (Bing and others) which pages are new or changed, so they need not wait for their next visit.
// Only public page addresses are sent. The key is public by design: it only proves that the request comes from this website.
const crypto = require('crypto');
const db = require('../db');
const { origin } = require('./automation');
const KEY = '7c1e5a90b3f24d6e8a2f4b17d95c3e60', NAME = 'indexnow_pages', EVERY = 12 * 3600000;
let lastTry = 0;

async function run(base, { force = false, send = fetch, now = Date.now() } = {}) {
  if (!force && now - lastTry < EVERY) return 0; lastTry = now;
  const map = await (await fetch(base + '/sitemap.xml')).text(), o = origin(), seen = {};
  for (const loc of [...map.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]).filter((u) => u.startsWith(o + '/'))) {
    const r = await fetch(base + loc.slice(o.length)); if (r.ok) seen[loc] = crypto.createHash('sha256').update(await r.text()).digest('hex').slice(0, 16);
  }
  let old = {}; try { old = JSON.parse(db.get('SELECT value FROM settings WHERE key=?', NAME)?.value || '{}'); } catch { /* first run */ }
  const changed = [...Object.keys(seen).filter((u) => seen[u] !== old[u]), ...Object.keys(old).filter((u) => !seen[u])];
  if (!changed.length) return 0;
  const r = await send('https://api.indexnow.org/indexnow', { method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8' }, body: JSON.stringify({ host: new URL(o).host, key: KEY, keyLocation: `${o}/${KEY}.txt`, urlList: changed.slice(0, 1000) }) });
  console.log(`[indexnow] ${changed.length} pages, answer ${r.status}`);
  if (r.status !== 200 && r.status !== 202) return 0; // not remembered, so the next round tries again
  db.run('INSERT OR REPLACE INTO settings(key,value,updated_at) VALUES(?,?,?)', NAME, JSON.stringify(seen), now);
  return changed.length;
}
function start(port) { // only on the live server
  if (!process.env.RENDER) return;
  const go = () => run(`http://127.0.0.1:${port}`).catch((e) => console.error('[indexnow]', e.message));
  setTimeout(go, 60000).unref(); setInterval(go, 3600000).unref();
}
module.exports = { KEY, run, start };
