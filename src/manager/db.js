'use strict';
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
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

// Only 1.21+ Java is supported (Shaan's rule).
function assertVersion(v) {
  const m = /^1\.(\d+)(?:\.(\d+))?$/.exec(String(v));
  if (!m || Number(m[1]) < 21) throw new Error('version must be 1.21 or newer (e.g. 1.21.4)');
}
function pub(r) {
  if (!r) return null;
  return { id: r.id, name: r.name, host: r.host, port: r.port, username: r.username, hasPassword: !!r.password_enc,
    auth: r.auth, version: r.version, via: !!r.via, joinCommand: r.join_command, autostart: !!r.autostart };
}
function list() { return db.prepare('SELECT * FROM bots ORDER BY id').all().map(pub); }
function get(id) { return pub(db.prepare('SELECT * FROM bots WHERE id=?').get(id)); }
function getRuntime(id) {
  const r = db.prepare('SELECT * FROM bots WHERE id=?').get(id);
  if (!r) return null;
  return { ...pub(r), password: decrypt(r.password_enc) };
}
function create(b) {
  assertVersion(b.version || '1.21.4');
  if (!b.host || !b.username) throw new Error('host and username required');
  const r = db.prepare(`INSERT INTO bots (name,host,port,username,password_enc,auth,version,via,join_command,autostart)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run(b.name || b.username, String(b.host), Number(b.port) || 25565, String(b.username),
    encrypt(b.password), b.auth === 'microsoft' ? 'microsoft' : 'offline', b.version || '1.21.4', b.via ? 1 : 0,
    b.joinCommand || '', b.autostart ? 1 : 0);
  return get(Number(r.lastInsertRowid));
}
function update(id, b) {
  const cur = db.prepare('SELECT * FROM bots WHERE id=?').get(id);
  if (!cur) return null;
  if (b.version !== undefined) assertVersion(b.version);
  const m = {
    name: b.name ?? cur.name, host: b.host ?? cur.host, port: b.port !== undefined ? Number(b.port) : cur.port,
    username: b.username ?? cur.username,
    password_enc: b.password !== undefined && b.password !== '' ? encrypt(b.password) : cur.password_enc,
    auth: b.auth ?? cur.auth, version: b.version ?? cur.version, via: b.via !== undefined ? (b.via ? 1 : 0) : cur.via,
    join_command: b.joinCommand ?? cur.join_command, autostart: b.autostart !== undefined ? (b.autostart ? 1 : 0) : cur.autostart,
  };
  db.prepare(`UPDATE bots SET name=?,host=?,port=?,username=?,password_enc=?,auth=?,version=?,via=?,join_command=?,autostart=? WHERE id=?`)
    .run(m.name, m.host, m.port, m.username, m.password_enc, m.auth, m.version, m.via, m.join_command, m.autostart, id);
  return get(id);
}
function remove(id) { return db.prepare('DELETE FROM bots WHERE id=?').run(id).changes > 0; }
module.exports = { list, get, getRuntime, create, update, remove, db };
