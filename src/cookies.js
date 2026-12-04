'use strict';
// Per-bot cookie jar (1.20.5+ cookies a server stores, e.g. "this client passed verification"), kept as a private file in the app data folder so it survives Stop/Start and app restarts.
// Cleared when the bot is removed. Only the bot's own engine reads it; it is never served over the API.
const fs = require('fs'), path = require('path');
const file = (id) => path.join(process.env.AFK_DATA || path.join(process.cwd(), 'data'), 'cookies', String(id).replace(/[^a-zA-Z0-9_-]/g, '_') + '.json');
function load(id, host) {
  const jar = new Map(); if (!id) return jar;
  try { const j = JSON.parse(fs.readFileSync(file(id), 'utf8')); if (j.host === host) for (const [k, v] of Object.entries(j.cookies || {})) jar.set(k.includes(':') ? k : 'minecraft:' + k, Buffer.from(v, 'base64')); } catch {}
  return jar;
}
function save(id, host, jar) {
  if (!id) return;
  try { fs.mkdirSync(path.dirname(file(id)), { recursive: true, mode: 0o700 }); const o = {}; for (const [k, v] of jar) o[k] = Buffer.from(v).toString('base64'); fs.writeFileSync(file(id), JSON.stringify({ host, cookies: o }), { mode: 0o600 }); } catch {}
}
function clear(id) { try { fs.unlinkSync(file(id)); } catch {} }
module.exports = { load, save, clear, file };
