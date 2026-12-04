'use strict';
const path = require('path');
let DatabaseSync;
try { if (process.env.AFK_SQLJS) throw new Error('forced'); ({ DatabaseSync } = require('node:sqlite')); } catch { ({ DatabaseSync } = require('./sqljs-adapter')); } // Android (Node 18) has no node:sqlite
const { DATA, encrypt, decrypt } = require('./crypto');

const db = new DatabaseSync(process.env.AFK_DB || path.join(DATA, 'bots.db'));
db.exec(`CREATE TABLE IF NOT EXISTS bots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  host TEXT NOT NULL,
  port INTEGER NOT NULL DEFAULT 25565,
  username TEXT NOT NULL,
  password_enc TEXT NOT NULL DEFAULT '',
  auth TEXT NOT NULL DEFAULT 'offline',
  version TEXT NOT NULL DEFAULT '1.21.4',
  via INTEGER NOT NULL DEFAULT 0,
  join_command TEXT NOT NULL DEFAULT '',
  autostart INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
)`);

try { db.exec("ALTER TABLE bots ADD COLUMN toggles TEXT NOT NULL DEFAULT ''"); } catch {}
try { db.exec("ALTER TABLE bots ADD COLUMN schedule TEXT NOT NULL DEFAULT ''"); } catch {}
try { db.exec("ALTER TABLE bots ADD COLUMN proxy_enc TEXT NOT NULL DEFAULT ''"); } catch {}
try { db.exec("ALTER TABLE bots ADD COLUMN webhook_enc TEXT NOT NULL DEFAULT ''"); } catch {}
try { db.exec("ALTER TABLE bots ADD COLUMN stop_cfg TEXT NOT NULL DEFAULT ''"); } catch {}
db.exec("CREATE TABLE IF NOT EXISTS chat_log (id INTEGER PRIMARY KEY AUTOINCREMENT, bot_id INTEGER NOT NULL, ts INTEGER NOT NULL, line TEXT NOT NULL)");
db.exec("CREATE INDEX IF NOT EXISTS chat_log_bot ON chat_log(bot_id, id)");
const CHAT_DAYS = 30, CHAT_CAP = 5000;
function addChat(botId, lines) {
  const ins = db.prepare('INSERT INTO chat_log (bot_id, ts, line) VALUES (?,?,?)'); const now = Date.now();
  for (const l of lines) ins.run(botId, now, String(l).slice(0, 500));
  if (Math.random() < 0.05) { db.prepare('DELETE FROM chat_log WHERE bot_id=? AND ts<?').run(botId, now - CHAT_DAYS * 86400000); db.prepare('DELETE FROM chat_log WHERE bot_id=? AND id NOT IN (SELECT id FROM chat_log WHERE bot_id=? ORDER BY id DESC LIMIT ?)').run(botId, botId, CHAT_CAP); }
}
function chatHistory(botId, limit = 200) { return db.prepare('SELECT ts, line FROM chat_log WHERE bot_id=? ORDER BY id DESC LIMIT ?').all(botId, Math.min(Math.max(limit, 1), 1000)).reverse(); }
const macroLib = require('../macros');
try { db.exec("ALTER TABLE bots ADD COLUMN macros TEXT NOT NULL DEFAULT ''"); } catch {}
try { db.exec("ALTER TABLE bots ADD COLUMN saved_msgs TEXT NOT NULL DEFAULT ''"); } catch {}
function getSaved(id) { try { return JSON.parse(db.prepare('SELECT saved_msgs FROM bots WHERE id=?').get(id)?.saved_msgs || '[]'); } catch { return []; } }
function setSaved(id, list) {
  if (!Array.isArray(list) || list.length > 30) throw new Error('saved messages: a list of at most 30');
  const clean = [...new Set(list.map((t) => { if (typeof t !== 'string' || !t.trim() || t.length > 200 || /[\r\n\x00]/.test(t)) throw new Error('each saved message must be 1-200 characters on one line'); return t.trim(); }))];
  db.prepare('UPDATE bots SET saved_msgs=? WHERE id=?').run(JSON.stringify(clean), id); return clean;
}
try { db.exec("ALTER TABLE bots ADD COLUMN waypoints TEXT NOT NULL DEFAULT ''"); } catch {}
function getWaypoints(id) { try { return JSON.parse(db.prepare('SELECT waypoints FROM bots WHERE id=?').get(id)?.waypoints || '[]'); } catch { return []; } }
function setWaypoints(id, list) {
  if (!Array.isArray(list) || list.length > 50) throw new Error('waypoints: a list of at most 50');
  const n = (v, w) => { v = Number(v); if (!Number.isFinite(v) || Math.abs(v) > 3e7) throw new Error(w + ' must be a number'); return Math.round(v * 10) / 10; };
  const clean = list.map((w) => { const name = typeof w?.name === 'string' ? w.name.trim() : ''; if (!name || name.length > 40 || /[\r\n\x00<>]/.test(name)) throw new Error('waypoint name must be 1-40 characters'); return { name, x: n(w.x, 'x'), y: n(w.y, 'y'), z: n(w.z, 'z') }; });
  db.prepare('UPDATE bots SET waypoints=? WHERE id=?').run(JSON.stringify(clean), id); return clean;
}
try { db.exec("ALTER TABLE bots ADD COLUMN viewer_cfg TEXT NOT NULL DEFAULT ''"); } catch {}
const viewerOf = (r) => { try { const o = JSON.parse(r.viewer_cfg || '{}'); return { on: !!o.on, firstPerson: !!o.firstPerson }; } catch { return { on: false, firstPerson: false }; } };
const guiJoin = require('../guijoin'), spamLib = require('../spam');
try { db.exec("ALTER TABLE bots ADD COLUMN spam TEXT NOT NULL DEFAULT ''"); } catch {}
try { db.exec("ALTER TABLE bots ADD COLUMN gui_join TEXT NOT NULL DEFAULT ''"); } catch {}
const proxyLib = require('../proxy'), notify = require('./notify');
const stopOf = (r) => { try { const o = JSON.parse(r.stop_cfg || '{}'); return { onHit: !!o.onHit, onPlayer: !!o.onPlayer }; } catch { return { onHit: false, onPlayer: false }; } };
function applyExtras(id, b) {
  if (b.webhook !== undefined) db.prepare('UPDATE bots SET webhook_enc=? WHERE id=?').run(b.webhook ? encrypt(notify.validate(b.webhook)) : '', id);
  if (b.macros !== undefined) db.prepare('UPDATE bots SET macros=? WHERE id=?').run(JSON.stringify(macroLib.validate(b.macros)), id);
  if (b.viewer !== undefined) db.prepare('UPDATE bots SET viewer_cfg=? WHERE id=?').run(JSON.stringify({ on: !!b.viewer?.on, firstPerson: !!b.viewer?.firstPerson }), id);
  if (b.spam !== undefined) db.prepare('UPDATE bots SET spam=? WHERE id=?').run(JSON.stringify(spamLib.validate(b.spam)), id);
  if (b.guiJoin !== undefined) db.prepare('UPDATE bots SET gui_join=? WHERE id=?').run(JSON.stringify(guiJoin.validate(b.guiJoin)), id);
  if (b.stop !== undefined) { const o = { onHit: !!b.stop?.onHit, onPlayer: !!b.stop?.onPlayer }; db.prepare('UPDATE bots SET stop_cfg=? WHERE id=?').run(JSON.stringify(o), id); }
}
const { validate: validSchedule } = require('./schedule');
const TOGGLE_KEYS = ['autoEatEnabled', 'antiAfkEnabled', 'autoRespawnEnabled', 'cameraEnabled'];
function getToggles(id) {
  const r = db.prepare('SELECT toggles FROM bots WHERE id=?').get(id);
  try { const t = JSON.parse(r?.toggles || '{}'); return Object.fromEntries(TOGGLE_KEYS.filter(k => typeof t[k] === 'boolean').map(k => [k, t[k]])); } catch { return {}; }
}
function saveToggles(id, t) {
  const o = Object.fromEntries(TOGGLE_KEYS.filter(k => typeof t?.[k] === 'boolean').map(k => [k, t[k]]));
  db.prepare('UPDATE bots SET toggles=? WHERE id=?').run(JSON.stringify(o), id);
}

// Only 1.21+ Java is supported (Shaan's rule).
function assertVersion(v) {
  if (v === 'auto') return;
  const m = /^1\.(\d+)(?:\.(\d+))?$/.exec(String(v));
  if (!m || Number(m[1]) < 21) throw new Error('version must be 1.21 or newer (e.g. 1.21.4)');
}
function clean(b, cur) {
  const o = {};
  if (b.host !== undefined || !cur) { const h = String(b.host ?? '').trim(); if (!h || /[\s\x00-\x1f]/.test(h)) throw new Error('invalid host'); o.host = h; }
  if (b.username !== undefined || !cur) { const u = String(b.username ?? '').trim(); if (!u || u.length > (b.auth === 'microsoft' || cur?.auth === 'microsoft' ? 64 : 16) || /[\s\x00-\x1f]/.test(u)) throw new Error('invalid username (1-16 chars, or up to 64 for Microsoft accounts; no spaces)'); o.username = u; }
  if (b.port !== undefined || !cur) { const n = b.port === undefined || b.port === '' ? 25565 : Number(b.port); if (!Number.isInteger(n) || n < 1 || n > 65535) throw new Error('invalid port'); o.port = n; }
  if (b.auth !== undefined) { if (!['offline', 'microsoft'].includes(b.auth)) throw new Error('invalid auth'); o.auth = b.auth; }
  return o;
}
function pub(r) {
  if (!r) return null;
  return { id: r.id, name: r.name, host: r.host, port: r.port, username: r.username, hasPassword: !!r.password_enc,
    auth: r.auth, version: r.version, via: !!r.via, joinCommand: r.join_command, viewer: viewerOf(r), macros: (() => { try { return JSON.parse(r.macros || '[]'); } catch { return []; } })(), spam: (() => { try { return JSON.parse(r.spam || '[]'); } catch { return []; } })(), guiJoin: (() => { try { return JSON.parse(r.gui_join || '[]'); } catch { return []; } })(), webhook: !!r.webhook_enc, stop: stopOf(r), proxy: (() => { try { return r.proxy_enc ? proxyLib.mask(proxyLib.parse(decrypt(r.proxy_enc))) : ''; } catch { return ''; } })(), autostart: !!r.autostart, schedule: (() => { try { return r.schedule ? JSON.parse(r.schedule) : null; } catch { return null; } })() };
}
function list() { return db.prepare('SELECT * FROM bots ORDER BY id').all().map(pub); }
function get(id) { return pub(db.prepare('SELECT * FROM bots WHERE id=?').get(id)); }
function getRuntime(id) {
  const r = db.prepare('SELECT * FROM bots WHERE id=?').get(id);
  if (!r) return null;
  return { ...pub(r), password: decrypt(r.password_enc), proxyUrl: r.proxy_enc ? decrypt(r.proxy_enc) : '', webhookUrl: r.webhook_enc ? decrypt(r.webhook_enc) : '' };
}
function create(b) {
  assertVersion(b.version || '1.21.4');
  const sched0 = validSchedule(b.schedule);
  if (b.proxy) proxyLib.parse(b.proxy);
  guiJoin.validate(b.guiJoin); spamLib.validate(b.spam); macroLib.validate(b.macros);
  if (b.webhook) notify.validate(b.webhook);
  const c = clean(b, null);
  const r = db.prepare(`INSERT INTO bots (name,host,port,username,password_enc,auth,version,via,join_command,autostart)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run(b.name || b.username, c.host, c.port, c.username,
    encrypt(b.password), b.auth === 'microsoft' ? 'microsoft' : 'offline', b.version || '1.21.4', b.via ? 1 : 0,
    b.joinCommand || '', b.autostart ? 1 : 0);
  if (b.proxy) db.prepare('UPDATE bots SET proxy_enc=? WHERE id=?').run(encrypt(proxyLib.parse(b.proxy) && b.proxy.trim()), Number(r.lastInsertRowid));
  applyExtras(Number(r.lastInsertRowid), b);
  if (sched0) db.prepare('UPDATE bots SET schedule=? WHERE id=?').run(JSON.stringify(sched0), Number(r.lastInsertRowid));
  return get(Number(r.lastInsertRowid));
}
function update(id, b) {
  const cur = db.prepare('SELECT * FROM bots WHERE id=?').get(id);
  if (!cur) return null;
  if (b.version !== undefined) assertVersion(b.version);
  const c = clean(b, cur);
  if (b.proxy !== undefined) db.prepare('UPDATE bots SET proxy_enc=? WHERE id=?').run(b.proxy ? encrypt(proxyLib.parse(b.proxy) && b.proxy.trim()) : '', id);
  if (b.webhook) notify.validate(b.webhook);
  applyExtras(id, b);
  const sched = b.schedule !== undefined ? validSchedule(b.schedule) : undefined;
  if (sched !== undefined) db.prepare('UPDATE bots SET schedule=? WHERE id=?').run(sched ? JSON.stringify(sched) : '', id);
  const m = {
    name: b.name ?? cur.name, host: c.host ?? cur.host, port: c.port ?? cur.port,
    username: c.username ?? cur.username,
    password_enc: b.password === null ? '' : (b.password !== undefined && b.password !== '' ? encrypt(b.password) : cur.password_enc),
    auth: c.auth ?? cur.auth, version: b.version ?? cur.version, via: b.via !== undefined ? (b.via ? 1 : 0) : cur.via,
    join_command: b.joinCommand ?? cur.join_command, autostart: b.autostart !== undefined ? (b.autostart ? 1 : 0) : cur.autostart,
  };
  db.prepare(`UPDATE bots SET name=?,host=?,port=?,username=?,password_enc=?,auth=?,version=?,via=?,join_command=?,autostart=? WHERE id=?`)
    .run(m.name, m.host, m.port, m.username, m.password_enc, m.auth, m.version, m.via, m.join_command, m.autostart, id);
  return get(id);
}
function remove(id) { try { require('../cookies').clear(id); } catch {} return db.prepare('DELETE FROM bots WHERE id=?').run(id).changes > 0; }
module.exports = { getWaypoints, setWaypoints, getSaved, setSaved, addChat, chatHistory, getToggles, saveToggles, TOGGLE_KEYS, list, get, getRuntime, create, update, remove, db };
