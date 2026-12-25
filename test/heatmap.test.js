const test = require('node:test'), assert = require('node:assert');
const H = require('./helpers');
test.before(H.start); test.after(H.stop);
test('a click counts for the page it was made on, and old clicks are put right', async () => {
  const c = new H.Client(); await c.consent({ analytics: true });
  const p = H.pv('/product/khamrah', { vp: 'm' });
  await c.post('/api/t/collect', { events: [p, { t: 'click', pv: p.pv, x: 50, y: 300, vp: 'm', doc_h: 2000 }] });
  assert.equal(H.db.get('SELECT path FROM clicks WHERE pageview_id=?', p.pv).path, '/product/khamrah');
  H.db.run("UPDATE clicks SET path='/' WHERE pageview_id=?", p.pv);
  const T = require('../server/services/tracking');
  assert.equal(T.fixClickPages(), 1); assert.equal(T.fixClickPages(), 0);
  assert.equal(H.db.get('SELECT path FROM clicks WHERE pageview_id=?', p.pv).path, '/product/khamrah');
});
