'use strict';
const db = require('./db');
const integrations = require('./services/integrations');
const automation = require('./services/automation');
const segments = require('./services/segments');
const privacy = require('./services/privacy');

const mark = (name, status) => db.run('INSERT OR REPLACE INTO job_runs(name,last_run,last_status) VALUES(?,?,?)', name, Date.now(), typeof status === 'string' ? status : JSON.stringify(status));
const last = (name) => db.get('SELECT last_run FROM job_runs WHERE name=?', name)?.last_run || 0;
let busy = false;

async function tick({ force = false } = {}) {
  if (busy) return; busy = true;
  try {
    const now = Date.now();
    mark('feedback_pictures', { removed: require('./services/reviews').cleanPhotos(now) });
    mark('unpaid_orders', { cancelled: require('./services/payhere').expireUnpaid(now) });
    mark('order_alerts', { sent: await require('./services/orderAlert').send() });
    const stock = require('./services/stockAlert'); mark('stock_alerts', { queued: stock.check(), sent: await stock.send() });
    mark('abandonment', automation.markAbandonments());
    mark('cart_reminders', { queued: automation.queueCartReminders() });
    mark('outbox', { sent: await automation.processOutbox() });
    mark('integrations', { processed: await integrations.flush() });
    if (force || now - last('segments') > 5 * 60000) { segments.compute(); automation.queueRetention(); mark('segments', 'ok'); }
    if (force || now - last('purge') > 24 * 3600000) mark('purge', privacy.purgeExpired());
  } catch (e) { console.error('[jobs]', e); mark('error', String(e.message)); }
  finally { busy = false; }
}
function start() { const t = setInterval(tick, 60000); t.unref(); setTimeout(tick, 5000).unref(); return t; }

module.exports = { tick, start };
