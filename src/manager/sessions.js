'use strict';
const { fork } = require('child_process');
const path = require('path');
const EventEmitter = require('events');
const db = require('./db');
const via = require('./via');
const { inWindow } = require('./schedule');

const WORKER = path.join(__dirname, '..', 'worker.js');
// Android (nodejs-mobile) cannot start Node child processes: run each bot in a worker_thread that looks like a forked child.
function forkThread() {
  const { Worker } = require('worker_threads');
  const w = new Worker(path.join(__dirname, '..', 'worker-thread.js'), { resourceLimits: { maxOldGenerationSizeMb: Number(process.env.AFK_BOT_HEAP_MB) || 96 }, stdout: false, stderr: false });
  const c = new EventEmitter(); c.pid = 'thread-' + w.threadId; c.connected = true;
  w.on('message', (m) => c.emit('message', m));
  w.on('error', (e) => { c.emit('message', { type: 'logBatch', payload: [{ msg: '[!] Worker error: ' + (e && e.message), type: 'error', time: new Date().toLocaleTimeString() }] }); });
  w.on('exit', (code) => { c.connected = false; c.emit('exit', code, null); });
  c.send = (m) => { try { w.postMessage(m); } catch {} };
  c.kill = () => { w.terminate(); };
  return c;
}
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
    cfg.versionAuto = cfg.version === 'auto'; this.lastKey = cfg.host + ':' + cfg.port;
    if (cfg.version === 'auto' && this.versionHint && this.versionHint.key === cfg.host + ':' + cfg.port) { cfg.version = version = this.versionHint.v; this.sys(`[Version] auto: using ${version} (the server behind the proxy asked for it earlier)`); }
    else if (cfg.version === 'auto') { try { cfg.version = version = await require('../autoversion').autoVersion(cfg.host, cfg.port, (l) => this.sys(l)); } catch { cfg.version = version = '1.21.4'; } }
    const needVia = cfg.via || (supported.length && !supported.includes(cfg.version));
    try {
      if (needVia && cfg.auth === 'microsoft') throw new Error('Microsoft login through ViaProxy is not supported yet (the proxy would connect offline). Use a server version Mineflayer speaks natively, or an offline-mode server.');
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
    const child = process.env.AFK_THREADS ? forkThread() : fork(WORKER, [], { stdio: ['ignore', process.env.AFK_WORKER_STDERR ? 'inherit' : 'ignore', process.env.AFK_WORKER_STDERR ? 'inherit' : 'ignore', 'ipc'], execArgv: ['--max-old-space-size=96'] });
    this.child = child;
    child.on('message', (m) => this.onMsg(m));
    child.on('exit', (code, sig) => { if (this.child === child) this.onExit(code, sig); });
    child.send({ type: 'start', cfg: { host, port, version, versionAuto: !!cfg.versionAuto, username: cfg.username, password: cfg.password, auth: cfg.auth, joinCommand: cfg.joinCommand, proxy: cfg.proxyUrl || '', stop: cfg.stop || {}, guiJoin: cfg.guiJoin || [], spam: cfg.spam || [], macros: cfg.macros || [], viewer: cfg.viewer || {}, toggles: db.getToggles(this.id), botId: this.id, guiPort: 0 } });
    this.sys(`[*] Worker pid ${child.pid} started for '${cfg.name}'`);
  }
  onMsg(m) {
    if (m.type === 'logBatch') { try { const ch = m.payload.filter((e) => e.type === 'chat').map((e) => e.msg); if (ch.length) db.addChat(this.id, ch); } catch {} for (const e of m.payload) { const hv = /\[Version\] The server \(behind a proxy\) wants (1\.\d+(?:\.\d+)?)/.exec(e.msg || ''); if (hv) this.versionHint = { key: this.lastKey, v: hv[1] }; this.logs.push(e); if (this.logs.length > LOG_RING) this.logs.shift(); } this.emit('log', m.payload); }
    else if (m.type === 'status') { this.status = { ...this.status, ...strip(m.payload) }; if (m.payload.connected) { this.state = 'running'; this.crashes = 0; } this.emit('state'); }
    else if (m.type === 'event') { try { const c = db.getRuntime(this.id); require('./notify').send(c && c.webhookUrl, c ? c.name : 'bot', m.payload.name, m.payload.text); } catch {} }
    else if (m.type === 'rpc') { const w = this.rpcs && this.rpcs.get(m.payload.id); if (w) { this.rpcs.delete(m.payload.id); clearTimeout(w.t); m.payload.error ? w.rej(new Error(m.payload.error)) : w.res(m.payload.result); } }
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
  rpc(op, args) {
    if (!this.child) return Promise.reject(new Error('bot not running'));
    this.rpcs = this.rpcs || new Map(); this.rpcSeq = (this.rpcSeq || 0) + 1; const id = this.rpcSeq;
    return new Promise((res, rej) => { const t = setTimeout(() => { this.rpcs.delete(id); rej(new Error('timed out')); }, 15000); this.rpcs.set(id, { res, rej, t }); this.child.send({ type: 'rpc', id, op, args }); });
  }
  toggle(key, value) {
    if (!db.TOGGLE_KEYS.includes(key) || typeof value !== 'boolean') throw new Error('unknown toggle');
    if (!this.child) { db.saveToggles(this.id, { ...db.getToggles(this.id), [key]: value }); this.toggles = { ...this.toggles, [key]: value }; this.emit('state'); return { ok: true, offline: true }; }
    this.child.send({ type: 'toggle', key, value }); return { ok: true };
  }
  captcha(answer) {
    if (typeof answer !== 'string' || !require('../captcha').ANSWER.test(answer)) throw new Error('answer must be 1-16 letters or digits');
    if (!this.child) throw new Error('bot not running');
    this.child.send({ type: 'captcha', answer });
  }
  command(line) { if (!this.child) throw new Error('bot not running'); this.child.send({ type: 'command', line: String(line).slice(0, 500) }); }
}
const strip = ({ password, host, port, proxy, ...rest }) => rest;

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
// Scheduler: acts only when a bot's window opens or closes (edge), so a manual
// start/stop inside or outside the window sticks until the next edge.
const lastWant = new Map();
function schedTick(now = new Date()) {
  for (const b of db.list()) {
    if (!b.schedule) { lastWant.delete(b.id); continue; }
    const want = inWindow(b.schedule, now), prev = lastWant.get(b.id);
    lastWant.set(b.id, want);
    const s = get(b.id);
    if (want && (prev === undefined || prev === false) && !s.wantRun) { s.sys(`[Schedule] Window ${b.schedule.start}-${b.schedule.end} (${b.schedule.tz}) opened, starting.`); s.start().catch(() => {}); }
    else if (!want && prev === true && s.wantRun) { s.sys('[Schedule] Window closed, stopping.'); s.stop(); }
  }
}
let schedTimer = null;
function startScheduler(ms = 15000) { clearInterval(schedTimer); schedTimer = setInterval(() => { try { schedTick(); } catch {} }, ms); schedTimer.unref(); schedTick(); }
module.exports = { schedTick, startScheduler, get, drop, stopAll, stopAllAndWait, all: () => [...sessions.values()] };
