'use strict';
// Shared helpers for the Node B2/B3/B4 benches. Own local Paper only (127.0.0.1:25565), console via /tmp/mc/in.fifo, log /tmp/mc/log.txt.
const fs = require('fs'), os = require('os'), path = require('path'), { execSync, spawn } = require('child_process');
const root = path.join(__dirname, '../..');
process.env.AFK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'afkbench-'));
const sessions = require(root + '/src/manager/sessions'), { start } = require(root + '/src/manager/server'), { ADMIN_TOKEN } = require(root + '/src/manager/crypto');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LOG = '/tmp/mc/log.txt', FIFO = '/tmp/mc/in.fifo';
const log = () => { try { return fs.readFileSync(LOG, 'utf8'); } catch { return ''; } };
const joinedCount = (prefix) => (log().match(new RegExp(prefix + '\\w* joined the game', 'g')) || []).length;
async function api() {
  const s = await start(0), base = `http://127.0.0.1:${s.port}`;
  return async (m, p, b) => (await fetch(base + '/api' + p, { method: m, headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN }, body: b ? JSON.stringify(b) : undefined })).json();
}
// RSS (MB) and CPU ticks summed over this process and all its descendants, from /proc.
function tree() {
  const pids = fs.readdirSync('/proc').filter((x) => /^\d+$/.test(x)).map(Number); const info = new Map();
  for (const p of pids) { try { const st = fs.readFileSync(`/proc/${p}/stat`, 'utf8'); const r = st.slice(st.lastIndexOf(')') + 2).split(' '); info.set(p, { ppid: +r[1], ticks: +r[11] + +r[12], rss: +r[21] * 4096 }); } catch {} }
  const kids = new Map(); for (const [p, i] of info) (kids.get(i.ppid) || kids.set(i.ppid, []).get(i.ppid)).push(p);
  let rss = 0, ticks = 0; const walk = (p) => { const i = info.get(p); if (i) { rss += i.rss; ticks += i.ticks; } for (const k of kids.get(p) || []) walk(k); }; walk(process.pid);
  return { rssMB: rss / 1048576, ticks };
}
const HZ = 100;
const cons = (cmd) => fs.writeFileSync(FIFO, cmd + '\n');
async function addBot(call, name, extra = {}) { const b = await call('POST', '/bots', { name, host: '127.0.0.1', port: 25565, username: name, version: '1.21.4', ...extra }); await call('POST', `/bots/${b.id}/start`); return b.id; }
module.exports = { sessions, sleep, LOG, log, joinedCount, api, tree, HZ, cons, addBot, execSync, spawn };
