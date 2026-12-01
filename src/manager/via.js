'use strict';
// ViaProxy sidecar: a local Java proxy that lets the bot speak one pinned
// protocol to the proxy while the proxy translates to the real server's
// version. One proxy process per distinct (host, port, targetVersion),
// shared by all bots that need it, stopped when the last one releases it.
const { spawn } = require('child_process');
const net = require('net');
const fs = require('fs');
const path = require('path');
const { DATA } = require('./crypto');

const JAR = process.env.VIAPROXY_JAR || path.join(DATA, 'ViaProxy.jar');
const JAVA = process.env.JAVA_BIN || 'java';
const proxies = new Map(); // key -> { proc, port, refs, ready:Promise }
let nextPort = Number(process.env.VIA_BASE_PORT) || 25600;

function freePort() {
  return new Promise((res, rej) => {
    const tryPort = (p) => { if (p > 65000) p = Number(process.env.VIA_BASE_PORT) || 25600; const s = net.createServer(); s.once('error', () => tryPort(p + 1)); s.listen(p, '127.0.0.1', () => s.close(() => { nextPort = p + 1; res(p); })); };
    tryPort(nextPort);
  });
}
function waitPort(port, proc, ms = 60000) {
  const end = Date.now() + ms;
  return new Promise((res, rej) => {
    const tick = () => {
      if (proc.exitCode !== null || proc.signalCode !== null) return rej(new Error('ViaProxy exited early (is Java 17+ installed? JAVA_BIN)'));
      const s = net.connect(port, '127.0.0.1');
      s.once('connect', () => { s.destroy(); res(); });
      s.once('error', () => { s.destroy(); Date.now() > end ? rej(new Error('ViaProxy start timeout')) : setTimeout(tick, 500); });
    };
    tick();
  });
}

async function acquire(host, port, version, log = () => {}) {
  if (!fs.existsSync(JAR)) throw new Error(`ViaProxy jar missing at ${JAR} (set VIAPROXY_JAR or put it in data/)`);
  const key = `${host}:${port}@${version}`;
  let p = proxies.get(key);
  if (p) { p.refs++; try { await p.ready; return p.port; } catch (e) { release(host, port, version); throw e; } }
  p = { proc: null, port: null, refs: 1 };
  proxies.set(key, p); // registered synchronously, before any await, so concurrent callers share it
  p.ready = start(p, key, host, port, version, log);
  try { await p.ready; return p.port; } catch (e) { release(host, port, version); throw e; }
}
async function start(p, key, host, port, version, log) {
  const bind = await freePort();
  p.port = bind;
  const args = [`-Xmx${process.env.VIA_XMX || '300M'}`, '-jar', JAR, 'cli', '--bind-address', `127.0.0.1:${bind}`, '--target-address', `${host}:${port}`,
    '--target-version', version, '--auth-method', 'NONE', '--chat-signing', 'false', '--log-ips', 'false'];
  const proc = spawn(JAVA, args, { cwd: DATA, stdio: ['ignore', 'pipe', 'pipe'] });
  proc.stdout.on('data', (d) => log(String(d).replace(/\x1b\[[0-9;]*m/g, '').trim()));
  proc.stderr.on('data', (d) => log(String(d).replace(/\x1b\[[0-9;]*m/g, '').trim()));
  p.proc = proc;
  proc.once('error', () => {});
  proc.once('exit', () => { if (proxies.get(key) === p) proxies.delete(key); });
  await waitPort(bind, proc);
  return bind;
}
function release(host, port, version) {
  const key = `${host}:${port}@${version}`;
  const p = proxies.get(key);
  if (!p) return;
  if (--p.refs <= 0) { proxies.delete(key); try { p.proc && p.proc.kill(); } catch {} }
}
function stopAll() { for (const p of proxies.values()) try { p.proc.kill(); } catch {} proxies.clear(); }
process.on('exit', stopAll);
module.exports = { acquire, release, stopAll, active: () => [...proxies.keys()] };
