'use strict';
// The shop's blog. Posts are written in a small, safe text format, rendered on the server so search engines read the full text.
// A post is public only when it is approved (status 'published') AND its date has come, so a week can be lined up in advance.
const fs = require('fs');
const path = require('path');
const db = require('../db');
const S = require('./settings');
const { httpErr } = require('./crm');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const LIVE = "status='published' AND publish_at<=?";
const live = (n = 100, exceptId = 0) => db.all(`SELECT * FROM posts WHERE ${LIVE} AND id<>? ORDER BY publish_at DESC LIMIT ?`, Date.now(), exceptId, n);
const find = (slug) => db.get(`SELECT * FROM posts WHERE slug=? AND ${LIVE}`, String(slug), Date.now()) || null;
const products = (p) => { try { return JSON.parse(p.product_ids || '[]'); } catch { return []; } };
const forProduct = (id, n = 3) => live(200).filter((p) => products(p).includes(id)).slice(0, n);

// **bold**, *italic*, [text](/page or https://...)
function inline(raw, canLink) {
  return esc(raw).replace(/\[([^\]]{1,200})\]\((\/[^\s)]*|https:\/\/[^\s)]+)\)/g, (_, t, u) => (u.startsWith('//') ? t : u.startsWith('/') ? (canLink(u) ? `<a href="${u}">${t}</a>` : t) : `<a href="${u}" rel="noopener">${t}</a>`))
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
}
// a link to an article that is not public yet is shown as plain text until its day comes
const linkable = (u) => { const m = u.match(/^\/blog\/([^/?#]+)/); return !m || !!find(m[1]); };
function render(md, canLink = linkable) {
  const out = [], lines = String(md || '').replace(/\r/g, '').split('\n'), I = (t) => inline(t, canLink); let i = 0;
  const take = (re) => { const a = []; while (i < lines.length && re.test(lines[i])) a.push(lines[i++]); return a; };
  while (i < lines.length) {
    const l = lines[i];
    if (!l.trim()) { i++; continue; }
    const h = l.match(/^(#{2,3}) (.+)/); if (h) { out.push(`<h${h[1].length}>${I(h[2])}</h${h[1].length}>`); i++; continue; }
    if (/^- /.test(l)) { out.push(`<ul>${take(/^- /).map((x) => `<li>${I(x.slice(2))}</li>`).join('')}</ul>`); continue; }
    const n = l.match(/^(\d+)\. /); if (n) { out.push(`<ol${+n[1] > 1 ? ` start="${+n[1]}"` : ''}>${take(/^\d+\. /).map((x) => `<li>${I(x.replace(/^\d+\. /, ''))}</li>`).join('')}</ol>`); continue; }
    if (/^\|.*\|\s*$/.test(l)) { const rows = take(/^\|.*\|\s*$/).map((x) => x.trim().slice(1, -1).split('|').map((c) => c.trim())); out.push(`<div class="tw"><table><thead><tr>${rows[0].map((c) => `<th>${I(c)}</th>`).join('')}</tr></thead><tbody>${rows.slice(1).map((r) => `<tr>${r.map((c) => `<td>${I(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`); continue; }
    const para = [lines[i++]]; while (i < lines.length && lines[i].trim() && !/^(#{2,3} |- |\d+\. |\|)/.test(lines[i])) para.push(lines[i++]);
    out.push(`<p>${I(para.join(' '))}</p>`);
  }
  return out.join('\n');
}
const minutes = (p) => Math.max(1, Math.round(String(p.body || '').split(/\s+/).length / 200));

const slugify = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
function save(id, b) {
  const cur = id ? db.get('SELECT * FROM posts WHERE id=?', id) : null; if (id && !cur) throw httpErr(404, 'Article not found');
  const title = String(b.title ?? '').trim().slice(0, 120), body = String(b.body ?? '').trim().slice(0, 40000); if (!title) throw httpErr(400, 'Title is required'); if (!body) throw httpErr(400, 'Write the article first');
  const slug = slugify(b.slug || cur?.slug || title); if (!slug) throw httpErr(400, 'Use English letters or numbers in the web address');
  if (db.get('SELECT 1 x FROM posts WHERE slug=? AND id<>?', slug, id || 0)) throw httpErr(409, 'Another article already uses this web address');
  const cover = String(b.cover ?? '').trim(); if (cover && !/^\/(uploads\/[a-f0-9]{24}|brand\/(blog|products)\/[a-z0-9-]{1,80})\.(jpg|png|webp)$/.test(cover)) throw httpErr(400, 'Upload the cover picture here');
  const ids = (Array.isArray(b.products) ? b.products : []).map(String).filter((x) => db.get('SELECT 1 x FROM products WHERE id=?', x)).slice(0, 6);
  const status = b.status === 'published' ? 'published' : 'draft', at = Number(b.publish_at) > 0 ? Math.round(Number(b.publish_at)) : (cur?.publish_at || (status === 'published' ? Date.now() : null)), now = Date.now();
  const v = [slug, title, String(b.description ?? '').trim().replace(/\s+/g, ' ').slice(0, 200), body, cover, JSON.stringify(ids), status, at, now];
  if (cur) { db.run('UPDATE posts SET slug=?,title=?,description=?,body=?,cover=?,product_ids=?,status=?,publish_at=?,updated_at=? WHERE id=?', ...v, id); return id; }
  return Number(db.run('INSERT INTO posts(slug,title,description,body,cover,product_ids,status,publish_at,updated_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)', ...v, now).lastInsertRowid);
}
// Approve every draft: the first goes live now, the rest one per day at 8:00 shop time, after anything already lined up.
function approveAll() {
  const drafts = db.all("SELECT id FROM posts WHERE status='draft' ORDER BY id"), now = Date.now(), DAY = 86400000;
  const last = db.get("SELECT MAX(publish_at) m FROM posts WHERE status='published'").m || 0;
  const at8 = (ms) => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: S.get('timezone'), hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23' }).formatToParts(new Date(ms)).map((x) => [x.type, +x.value])); return Math.floor(ms / 1000) * 1000 + ((8 - p.hour) * 3600 - p.minute * 60 - p.second) * 1000; };
  let next = last > now - DAY / 2 ? at8(last + DAY) : now;
  db.tx(() => { for (const d of drafts) { db.run("UPDATE posts SET status='published', publish_at=?, updated_at=? WHERE id=?", next, now, d.id); next = at8(next + DAY); } });
  return drafts.length;
}
// Articles that ship with the site arrive once, as drafts, or live when the file says "status: published". Deleting or editing one is respected for good.
function seed() {
  const dir = path.join(__dirname, '..', 'content', 'blog'); if (!fs.existsSync(dir)) return;
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort((a, b) => parseInt(a) - parseInt(b));
  for (const f of files) {
    const slug = f.replace(/^\d+-|\.md$/g, ''); if (!db.run('INSERT OR IGNORE INTO posts_seeded(slug) VALUES(?)', slug).changes) continue;
    const [head, ...rest] = fs.readFileSync(path.join(dir, f), 'utf8').split('\n---\n'), h = Object.fromEntries(head.split('\n').map((l) => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 1).trim()]));
    db.run("INSERT OR IGNORE INTO posts(slug,title,description,body,cover,product_ids,status,publish_at,updated_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)", slug, h.title, h.description, rest.join('\n---\n').trim(), h.cover, JSON.stringify(h.products ? h.products.split(/,\s*/) : []), h.status === 'published' ? 'published' : 'draft', h.status === 'published' ? Date.now() : null, Date.now(), Date.now());
  }
}
module.exports = { esc, live, find, products, forProduct, render, minutes, save, approveAll, seed, slugify };
