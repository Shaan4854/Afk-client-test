'use strict';
// node:sqlite look-alike on top of sql.js (SQLite compiled to wasm), for runtimes without
// node:sqlite (nodejs-mobile is Node 18). The caller loads sql.js first and sets global.__SQLJS.
// The database lives in memory and is written to the file shortly after every change.
const fs = require('fs');
class StatementSync {
  constructor(db, sql) { this.d = db; this.sql = sql; }
  _bind(p) { return p.map((v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v)); }
  run(...p) {
    this.d._db.run(this.sql, this._bind(p));
    const changes = this.d._db.getRowsModified();
    const r = this.d._db.exec('SELECT last_insert_rowid()');
    this.d._dirty();
    return { changes, lastInsertRowid: r[0] ? r[0].values[0][0] : 0 };
  }
  all(...p) {
    const st = this.d._db.prepare(this.sql); const rows = [];
    try { st.bind(this._bind(p)); while (st.step()) rows.push(st.getAsObject()); } finally { st.free(); }
    return rows;
  }
  get(...p) { return this.all(...p)[0]; }
}
const OPEN = new Set();
const flushAll = () => { for (const d of OPEN) { clearTimeout(d._t); d._t = null; d._save(); } };
process.on('exit', flushAll); process.on('SIGTERM', () => { flushAll(); process.exit(0); }); process.on('SIGINT', () => { flushAll(); process.exit(0); });
class DatabaseSync {
  constructor(file) {
    const SQL = global.__SQLJS; if (!SQL) throw new Error('sql.js not loaded');
    this._file = file; this._t = null; OPEN.add(this);
    this._db = file && fs.existsSync(file) ? new SQL.Database(fs.readFileSync(file)) : new SQL.Database();
  }
  exec(sql) { this._db.run(sql); this._dirty(); }
  prepare(sql) { return new StatementSync(this, sql); }
  _dirty() { if (!this._file || this._t) return; this._t = setTimeout(() => { this._t = null; this._save(); }, 800); if (this._t.unref) this._t.unref(); }
  _save() { try { const tmp = this._file + '.tmp'; fs.writeFileSync(tmp, Buffer.from(this._db.export())); fs.renameSync(tmp, this._file); } catch (e) { console.error('[db] save failed:', e.message); } }
  close() { OPEN.delete(this); clearTimeout(this._t); this._t = null; this._save(); this._db.close(); }
}
module.exports = { DatabaseSync };
