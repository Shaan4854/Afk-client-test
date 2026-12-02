'use strict';
// Spam chat/commands on a fixed or random timer. Per bot, max 3 entries.
const logger = require('./logger');
function validate(list) {
  if (list === undefined || list === null || list === '') return [];
  if (!Array.isArray(list) || list.length > 3) throw new Error('spam must be a list of at most 3 entries');
  return list.map((e) => {
    const text = typeof e?.text === 'string' ? e.text.trim() : '';
    if (!text || text.length > 200 || /[\r\n\x00]/.test(text)) throw new Error('spam text must be 1-200 characters on one line');
    const every = Number(e.everySec), jitter = Number(e.randomSec || 0);
    if (!Number.isFinite(every) || every < 5 || every > 86400) throw new Error('spam interval must be 5 to 86400 seconds');
    if (!Number.isFinite(jitter) || jitter < 0 || jitter > 3600) throw new Error('spam random extra must be 0 to 3600 seconds');
    return { text, everySec: every, randomSec: jitter };
  });
}
function attach(bot, list) {
  if (!list || !list.length) return;
  const timers = new Set(); let dead = false;
  bot.once('spawn', () => list.forEach((e) => {
    const tick = () => { if (dead) return; const t = setTimeout(() => { timers.delete(t); try { bot.chat(e.text); logger.log('[Spam] Sent: ' + e.text.slice(0, 60)); } catch {} tick(); }, (e.everySec + Math.random() * e.randomSec) * 1000); timers.add(t); };
    tick();
  }));
  const stop = () => { dead = true; timers.forEach(clearTimeout); timers.clear(); };
  bot.once('end', stop); bot._client.once('end', stop);
}
module.exports = { validate, attach };
