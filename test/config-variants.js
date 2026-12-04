'use strict';
// Server-driven configuration-phase packets a captcha / verification / proxy stack may use, on a local mock (1.21.4, offline). A vanilla client answers all of them;
// a strict server blank-kicks a client that does not. The mock waits for each answer (like such a server), then lets the bot in. Runs at first join AND after the
// captcha is passed (server sends start_configuration, plays the same exchange again, then finish_configuration back to play).
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), mc = require('minecraft-protocol');
process.env.AFK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'afkcv-'));
const sessions = require('../src/manager/sessions'), { start } = require('../src/manager/server'), { ADMIN_TOKEN } = require('../src/manager/crypto');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms) => { const t = Date.now(); for (;;) { try { const v = await fn(); if (v) return v; } catch {} if (Date.now() - t > ms) return false; await sleep(250); } };
const UUID = '11111111-2222-3333-4444-555555555555';
(async () => {
  const s = await start(0), base = `http://127.0.0.1:${s.port}`;
  const call = async (m, p, b) => { const r = await fetch(base + '/api' + p, { method: m, headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN }, body: b ? JSON.stringify(b) : undefined }); let j = null; try { j = await r.json(); } catch {} return { status: r.status, body: j }; };
  const srv = mc.createServer({ 'online-mode': false, version: '1.21.4', port: 0, host: '127.0.0.1', maxPlayers: 5 });
  await new Promise((r) => srv.on('listening', r)); const port = srv.socketServer.address().port;
  const rounds = []; // one entry per scripted exchange
  const exchange = (c, label) => new Promise((resolve) => {
    const got = {}; const want = ['cookie', 'known', 'pong', 'pack_accepted', 'pack_loaded', 'keepalive'];
    const on = (ev, fn) => c.on(ev, fn);
    on('cookie_response', (p) => { if (c.state === 'configuration') got.cookie = p.key; });
    on('select_known_packs', (p) => { if (c.state === 'configuration') got.known = (p.packs || []).length; });
    on('pong', (p) => { if (c.state === 'configuration' && p.id === 7) got.pong = true; });
    on('resource_pack_receive', (p) => { if (c.state === 'configuration') { if (p.result === 3) got.pack_accepted = true; if (p.result === 0) got.pack_loaded = true; } });
    on('keep_alive', (p) => { if (c.state === 'configuration' && String(p.keepAliveId) === '99') got.keepalive = true; });
    c.write('cookie_request', { cookie: 'minecraft:verified' });
    c.write('select_known_packs', { packs: [{ namespace: 'minecraft', id: 'core', version: '1.21.4' }] });
    c.write('ping', { id: 7 });
    c.write('add_resource_pack', { uuid: UUID, url: 'http://127.0.0.1:9/none.zip', hash: '0'.repeat(40), forced: true, promptMessage: undefined });
    c.write('custom_report_details', { details: [{ key: 'a', value: 'b' }] });
    c.write('server_links', { links: [{ hasKnownType: true, knownType: 0, unknownType: undefined, link: 'https://example.invalid' }] });
    c.write('keep_alive', { keepAliveId: 99n });
    const t0 = Date.now(); const iv = setInterval(() => { if (want.every((k) => got[k] !== undefined) || Date.now() - t0 > 6000) { clearInterval(iv); rounds.push({ label, got, ok: want.every((k) => got[k] !== undefined) }); resolve(); } }, 100);
  });
  let first = true;
  srv.on('login', (c) => { // hold the server's own finish_configuration until the scripted exchange is answered
    const w = c.write.bind(c); c.write = (n, p) => { if (n === 'finish_configuration' && first) { first = false; exchange(c, 'first join (configuration)').then(() => w(n, p)); return; } return w(n, p); };
  });
  srv.on('playerJoin', async (c) => {
    try { c.write('login', { entityId: c.id, isHardcore: false, worldNames: ['minecraft:overworld'], maxPlayers: 5, viewDistance: 10, simulationDistance: 10, reducedDebugInfo: false, enableRespawnScreen: true, doLimitedCrafting: false, worldState: { dimension: 0, name: 'minecraft:overworld', hashedSeed: 0, gamemode: 0, previousGamemode: 255, isDebug: false, isFlat: false, death: undefined, portalCooldown: 0, seaLevel: 63 }, enforcesSecureChat: false }); } catch (e) { console.log('login write', e.message); }
    try { c.write('position', { teleportId: 1, x: 0, y: 100, z: 0, dx: 0, dy: 0, dz: 0, yaw: 0, pitch: 0, flags: 0 }); } catch {}
    if (c.reconfigured) return; c.reconfigured = true;
    await sleep(2500); // "captcha passed": server puts the client back into configuration
    c.write('start_configuration', {}); await new Promise((r) => c.once('configuration_acknowledged', r)); c.state = 'configuration';
    await exchange(c, 'after captcha (start_configuration)');
    c.write('finish_configuration', {}); c.once('finish_configuration', () => { c.state = 'play'; c.back = true; });
  });
  const b = (await call('POST', '/bots', { name: 'cv', host: '127.0.0.1', port, version: '1.21.4', username: 'VariantBot' })).body; await call('POST', `/bots/${b.id}/start`); const ses = sessions.get(b.id);
  await until(() => rounds.length >= 2, 30000);
  // The mock never spawns the bot (no chunks), so "connected" arrives via the 6 s login-lobby fallback in
  // connection.js, not via spawn. Awaiting it is required: the old fixed 3 s sleep raced that timer and lost
  // whenever round 2 finished fast (E < ~0.3 s) - which is exactly what answering configuration replies at
  // once (a4de7ef) causes. The old 400 ms reply queue accidentally hid the race by slowing round 2 down.
  assert(await until(() => ses.status.connected, 9000), 'bot not connected at the end');
  const logs = ses.logs.map((l) => l.msg);
  console.log(JSON.stringify(rounds));
  for (const r of rounds) assert(r.ok, `client did not answer everything at "${r.label}": ${JSON.stringify(r.got)}`);
  assert.equal(rounds.length, 2, 'second exchange (after captcha) did not happen');
  assert(!logs.some((m) => /Worker exited|Uncaught|Kicked:|Disconnected:/.test(m)), 'bot errored/kicked: ' + JSON.stringify(logs.slice(-6)));

  console.log('[PASS] cookie_request, select_known_packs, ping, forced resource pack, keep_alive, report details, server links answered at first join and after the captcha reconfiguration; bot stays connected');
  ses.stop(); await sleep(500); process.exit(0);
})().catch((e) => { console.log('[FAIL]', e.stack.split('\n').slice(0, 3).join(' | ')); process.exit(1); });
