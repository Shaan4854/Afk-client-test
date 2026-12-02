'use strict';
// Discord webhook alerts. Fire-and-forget, never throws, rate limited per event name.
const last = new Map();
const MIN_GAP_MS = Number(process.env.AFK_WEBHOOK_GAP_MS || 20000);
function validate(url) {
  let u; try { u = new URL(String(url).trim()); } catch { throw new Error('invalid webhook URL'); }
  const discord = u.protocol === 'https:' && ['discord.com', 'discordapp.com', 'canary.discord.com', 'ptb.discord.com'].includes(u.hostname) && u.pathname.startsWith('/api/webhooks/');
  const localTest = process.env.AFK_ALLOW_LOCAL_WEBHOOK === '1' && u.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(u.hostname);
  if (!discord && !localTest) throw new Error('webhook must be a https://discord.com/api/webhooks/... URL');
  return u.toString();
}
const ICON = { kick: '🥾', captcha: '🧩', joined: '✅', stopped: '🛑', disconnected: '🔌', parked: '⏸️' };
async function send(url, botName, name, text) {
  if (!url) return false;
  const key = url + '|' + name, now = Date.now();
  if (now - (last.get(key) || 0) < MIN_GAP_MS) return false;
  last.set(key, now);
  try {
    const content = `${ICON[name] || 'ℹ️'} **${String(botName).slice(0, 60)}**: ${String(text).replace(/@/g, '@\u200b').slice(0, 1500)}`;
    const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content, allowed_mentions: { parse: [] } }), signal: AbortSignal.timeout(5000) });
    return r.ok;
  } catch { return false; }
}
module.exports = { validate, send };
