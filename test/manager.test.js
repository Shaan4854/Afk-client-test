'use strict';
// Integration test: needs a Minecraft server on MC_HOST:MC_PORT (default 127.0.0.1:25565, offline mode).
// Optional: MC_VERSION (default 1.21.4), TEST_VIA=1 to also test ViaProxy against MC_VIA_VERSION server.
const assert = require('assert');
const os = require('os'), path = require('path'), fs = require('fs');
process.env.AFK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'afk-'));
const dataJar = path.join(__dirname, '..', 'data', 'ViaProxy.jar');
if (fs.existsSync(dataJar)) process.env.VIAPROXY_JAR = dataJar;
const { io } = require('socket.io-client');
const db = require('../src/manager/db');
const sessions = require('../src/manager/sessions');
const { start } = require('../src/manager/server');
const { ADMIN_TOKEN } = require('../src/manager/crypto');

const HOST = process.env.MC_HOST || '127.0.0.1', PORT = Number(process.env.MC_PORT) || 25565, VER = process.env.MC_VERSION || '1.21.4';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms, label) { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(300); } throw new Error('timeout: ' + label); }
let fails = 0;
const t = async (label, fn) => { if (process.env.VIA_ONLY && !/^ViaProxy/.test(label)) return; try { await fn(); console.log('[PASS]', label); } catch (e) { fails++; console.error('[FAIL]', label, '-', e.message); } };

(async () => {
  const s = await start(0);
  const base = `http://127.0.0.1:${s.port}`;
  const call = (m, p, b, tok = ADMIN_TOKEN) => fetch(base + '/api' + p, { method: m, headers: { 'content-type': 'application/json', 'x-admin-token': tok }, body: b ? JSON.stringify(b) : undefined }).then(async (r) => ({ status: r.status, body: await r.json() }));

  await t('API rejects missing/wrong token', async () => { assert.equal((await call('GET', '/bots', null, 'nope')).status, 401); });
  await t('rejects version below 1.21', async () => { const r = await call('POST', '/bots', { host: HOST, username: 'x', version: '1.20.4' }); assert.equal(r.status, 400); });
  await t('socket without token refused', async () => { const c = io(base, { auth: { token: 'bad' }, reconnection: false }); const err = await new Promise((res) => c.on('connect_error', res)); assert(/unauthorized/.test(err.message)); c.close(); });

  await t('validation: bad port/host/auth/empty command rejected', async () => {
    assert.equal((await call('POST', '/bots', { host: HOST, username: 'x', port: 70000, version: VER })).status, 400);
    assert.equal((await call('POST', '/bots', { host: ' ', username: 'x', version: VER })).status, 400);
    assert.equal((await call('POST', '/bots', { host: HOST, username: 'x', auth: 'foo', version: VER })).status, 400);
  });
  let a, b;
  await t('create 2 bots; password never returned, stored encrypted', async () => {
    a = (await call('POST', '/bots', { name: 'A', host: HOST, port: PORT, username: 'AfkA', password: 'secret123', version: VER })).body;
    b = (await call('POST', '/bots', { name: 'B', host: HOST, port: PORT, username: 'AfkB', version: VER })).body;
    assert(a.id && b.id && a.hasPassword && !JSON.stringify(a).includes('secret123'));
    const raw = db.db.prepare('SELECT password_enc FROM bots WHERE id=?').get(a.id).password_enc;
    assert(raw.startsWith('v1:') && !raw.includes('secret123'));
    assert.equal(db.getRuntime(a.id).password, 'secret123');
  });

  const sock = io(base, { auth: { token: ADMIN_TOKEN } });
  const roomEvents = { A: 0, B: 0 };
  sock.on('logBatch', (d) => { if (a && d.id === a.id) roomEvents.A++; if (b && d.id === b.id) roomEvents.B++; });
  await new Promise((r) => sock.on('connect', r));
  if (a) sock.emit('subscribe', a.id);

  await t('both bots join server in separate processes', async () => {
    await call('POST', `/bots/${a.id}/start`); await call('POST', `/bots/${b.id}/start`);
    await waitFor(async () => (await call('GET', '/bots')).body.every((x) => x.state === 'running'), 60000, 'both running');
    const list = (await call('GET', '/bots')).body;
    assert.notEqual(list[0].pid, list[1].pid);
  });
  await t('socket room isolation: only subscribed bot logs arrive', async () => {
    await call('POST', `/bots/${b.id}/command`, { line: '.help' }); await sleep(800);
    assert(roomEvents.A > 0, 'no events for A'); assert.equal(roomEvents.B, 0);
  });
  await t('command reaches bot (chat appears in log history)', async () => {
    await call('POST', `/bots/${a.id}/command`, { line: 'hello from A' });
    await waitFor(() => sessions.get(a.id).logs.some((l) => /hello from A/.test(l.msg)), 8000, 'chat echo');
  });
  await t('crash recovery: killed worker is restarted and rejoins', async () => {
    const pid = sessions.get(a.id).child.pid; process.kill(pid, 'SIGKILL');
    await waitFor(() => sessions.get(a.id).state === 'running' && sessions.get(a.id).child?.pid !== pid, 60000, 'restart');
  });
  await t('empty command rejected', async () => { assert.equal((await call('POST', `/bots/${a.id}/command`, {})).status, 400); });
  await t('stop works, worker gone', async () => {
    await call('POST', `/bots/${a.id}/stop`); await waitFor(() => sessions.get(a.id).state === 'stopped', 8000, 'stopped');
  });
  if (process.env.TEST_VIA) await t(`ViaProxy: join ${process.env.MC_VIA_VERSION} server from pinned client`, async () => {
    const v = (await call('POST', '/bots', { name: 'V', host: HOST, port: Number(process.env.MC_VIA_PORT) || PORT, username: 'AfkVia', version: process.env.MC_VIA_VERSION, via: true })).body;
    await call('POST', `/bots/${v.id}/start`);
    await waitFor(() => sessions.get(v.id).state === 'running', 90000, 'via bot running');
    assert(sessions.get(v.id).viaKey, 'no via proxy used');
  });
  sessions.stopAll(); await sleep(1500);
  if (fails) for (const x of sessions.all()) console.log('LOGS', x.id, JSON.stringify(x.logs.slice(-8).map(l=>l.msg)));
  console.log(fails ? `\n${fails} FAILED` : '\nAll manager tests passed');
  process.exit(fails ? 1 : 0);
})();
