'use strict';
const { fork } = require('child_process');
const path = require('path');
const EventEmitter = require('events');
const db = require('./db');
const via = require('./via');

const WORKER = path.join(__dirname, '..', 'worker.js');
const CLIENT_VERSION = process.env.VIA_CLIENT_VERSION || '1.21.4'; // protocol the bot speaks to ViaProxy
const LOG_RING = 300;
let supported = [];
try { supported = require('mineflayer/lib/version').testedVersions || []; } catch {}

class Session extends EventEmitter {
  constructor(id) {
    super();
    this.id = id; this.child = null; this.state = 'stopped'; // stopped|starting|running|crashed
    this.status = {}; this.toggles = {}; this.stats = null; this.logs = [];
    this.wantRun = false; this.crashes = 0; this.viaKey = null; this.restartTimer = null;
  }
  snapshot() { return { id: this.id, state: this.state, status: this.status, toggles: this.toggles, stats: this.stats, pid: this.child?.pid || null, via: this.viaKey }; }
  pushLog(entry) { this.logs.push(entry); if (this.logs.length > LOG_RING) this.logs.shift(); this.emit('log', [entry]); }
  sys(msg, type = 'system') { this.pushLog({ msg, type, time: new Date().toLocaleTimeString() }); }

  async start() {
    if (this.child || this.state === 'starting') return;
    let cfg;
    try { cfg = db.getRuntime(this.id); } catch (e) { this.sys(`[!] ${e.message}`, 'error'); this.state = 'crashed'; this.emit('state'); return; }
    if (!cfg) throw new Error('no such bot');
    this.wantRun = true; if (!this.restartTimer) this.crashes = this.crashes; this.state = 'starting'; this.emit('state');
    let host = cfg.host, port = cfg.port, version = cfg.version;
    const needVia = cfg.via || (supported.length && !supported.includes(cfg.version));
    try {
      if (needVia) {
        this.sys(`[Via] Starting ViaProxy sidecar → ${cfg.host}:${cfg.port} (server ${cfg.version}, bot speaks ${CLIENT_VERSION})`);
        const p = await via.acquire(cfg.host, cfg.port, cfg.version, (l) => l && this.sys(`[Via] ${l.slice(0, 200)}`));
        this.viaKey = `${cfg.host}:${cfg.port}@${cfg.version}`;
        this.viaArgs = [cfg.host, cfg.port, cfg.version];
        host = '127.0.0.1'; port = p; version = CLIENT_VERSION;
      }
    } catch (e) {
      this.sys(`[!] ${e.message}`, 'error'); this.crashes++; this.state = 'crashed'; this.emit('state'); this.scheduleRestart(); return;
    }
    if (!this.wantRun) { this.releaseVia(); this.state = 'stopped'; this.emit('state'); return; } // stopped while ViaProxy was starting
    const child = fork(WORKER, [], { stdio: ['ignore', process.env.AFK_WORKER_STDERR ? 'inherit' : 'ignore', process.env.AFK_WORKER_STDERR ? 'inherit' : 'ignore', 'ipc'], execArgv: ['--max-old-space-size=96'] });
    this.child = child;
    child.on('message', (m) => this.onMsg(m));
    child.on('exit', (code, sig) => { if (this.child === child) this.onExit(code, sig); });
    child.send({ type: 'start', cfg: { host, port, version, username: cfg.username, password: cfg.password, auth: cfg.auth, joinCommand: cfg.joinCommand, toggles: db.getToggles(this.id), guiPort: 0 } });
    this.sys(`[*] Worker pid ${child.pid} started for '${cfg.name}'`);
  }
  onMsg(m) {
    if (m.type === 'logBatch') { for (const e of m.payload) { this.logs.push(e); if (this.logs.length > LOG_RING) this.logs.shift(); } this.emit('log', m.payload); }
    else if (m.type === 'status') { this.status = { ...this.status, ...strip(m.payload) }; if (m.payload.connected) { this.state = 'running'; this.crashes = 0; } this.emit('state'); }
    else if (m.type === 'toggles') { this.toggles = m.payload; try { db.saveToggles(this.id, m.payload); } catch {} this.emit('state'); }
    else if (m.type === 'stats') { this.stats = m.payload; this.emit('stats', m.payload); }
  }
  onExit(code, sig) {
    this.child = null; this.releaseVia();
    if (!this.wantRun) { this.state = 'stopped'; this.stats = null; this.emit('state'); return; }
    this.crashes++; this.state = 'crashed'; this.emit('state');
    this.sys(`[!] Worker exited (code ${code}, ${sig || 'no signal'}) — restarting`, 'error');
    this.scheduleRestart();
  }
  scheduleRestart() {
    clearTimeout(this.restartTimer);
    const delay = Math.min(60000, 2000 * 2 ** Math.min(this.crashes, 5));
    this.restartTimer = setTimeout(() => { if (this.wantRun) this.start().catch(() => {}); }, delay);
  }
  releaseVia() { if (this.viaArgs) { via.release(...this.viaArgs); this.viaArgs = null; this.viaKey = null; } }
  stop() {
    this.wantRun = false; this.crashes = 0; clearTimeout(this.restartTimer);
    if (this.child) { try { this.child.send({ type: 'stop' }); } catch {} const c = this.child; setTimeout(() => { try { c.kill('SIGKILL'); } catch {} }, 3000); }
    else { this.state = 'stopped'; this.emit('state'); }
  }
  command(line) { if (!this.child) throw new Error('bot not running'); this.child.send({ type: 'command', line: String(line).slice(0, 500) }); }
}
const strip = ({ password, host, port, ...rest }) => rest;

const sessions = new Map();
function get(id) { if (!sessions.has(id)) sessions.set(id, new Session(id)); return sessions.get(id); }
function drop(id) { const s = sessions.get(id); if (s) { s.stop(); sessions.delete(id); } }
function stopAll() { for (const s of sessions.values()) s.stop(); }
// resolves once every worker has exited (SIGKILL fallback inside stop())
function stopAllAndWait(ms = 4000) {
  stopAll();
  const end = Date.now() + ms;
  return new Promise((res) => { const t = setInterval(() => { if (![...sessions.values()].some((s) => s.child) || Date.now() > end) { clearInterval(t); res(); } }, 100); });
}
module.exports = { get, drop, stopAll, stopAllAndWait, all: () => [...sessions.values()] };
