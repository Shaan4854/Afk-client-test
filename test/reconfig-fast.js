'use strict';
// Vanilla 1.21.4 on a reconfiguration (play -> configuration, e.g. a proxy switching backends after a captcha): the client answers ONLY
// configuration_acknowledged, re-sends no brand and no client information (the proxy replays those), and answers finish_configuration at once.
// Regression: the BungeeCord hold window used to QUEUE the finish_configuration reply and flush it 400 ms later, when the client was already
// back in play: the reply never reached the proxy, the reconfiguration never completed, and the proxy blank-kicked us (blockfun post-captcha).
// Scenario A: finish_configuration immediately after the ack (a proxy whose backend is ready). Scenario B: finish 600 ms later (slow proxy).
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), mc = require('minecraft-protocol');
process.env.AFK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'afkrf-'));
const sessions = require('../src/manager/sessions'), { start } = require('../src/manager/server'), { ADMIN_TOKEN } = require('../src/manager/crypto');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms) => { const t = Date.now(); for (;;) { try { const v = await fn(); if (v) return v; } catch {} if (Date.now() - t > ms) return false; await sleep(100); } };
(async () => {
  const s = await start(0), base = `http://127.0.0.1:${s.port}`;
  const call = async (m, p, b) => { const r = await fetch(base + '/api' + p, { method: m, headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN }, body: b ? JSON.stringify(b) : undefined }); let j = null; try { j = await r.json(); } catch {} return { status: r.status, body: j }; };
  const srv = mc.createServer({ 'online-mode': false, version: '1.21.4', port: 0, host: '127.0.0.1', maxPlayers: 5 });
  await new Promise((r) => srv.on('listening', r)); const port = srv.socketServer.address().port;
  const rounds = []; let cur = null, joins = 0;
  srv.on('connection', (c) => {
    c.on('error', (e) => console.log('[mock] server-side parse error while state=' + c.state + ':', e.message.split('\n')[0]));
    c.on('finish_configuration', () => { if (c.state === 'configuration') c.state = 'play'; }); // a real server/proxy flips back to play
    c.on('packet', (d, m) => { if (cur && m.state !== 'play') { cur.rec.push({ n: m.name, t: Date.now() - cur.t0, st: m.state }); if (m.name === 'finish_configuration' && m.state === 'configuration') cur.finishedAt = Date.now() - cur.t0; } });
  });
  const reconfigure = async (c, finishDelay) => {
    cur = { rec: [], t0: Date.now(), finishedAt: -1 }; rounds.push(cur);
    c.write('start_configuration', {});
    await new Promise((r) => c.once('configuration_acknowledged', r));
    c.state = 'configuration';
    await sleep(finishDelay);
    cur.t0 = Date.now(); // measure the finish reply from when finish_configuration was sent
    c.write('finish_configuration', {});
    await until(() => cur.finishedAt >= 0, 5000);
  };
  srv.on('playerJoin', async (c) => {
    joins++; if (joins > 1) return;
    try { c.write('login', { entityId: c.id, isHardcore: false, worldNames: ['minecraft:overworld'], maxPlayers: 5, viewDistance: 10, simulationDistance: 10, reducedDebugInfo: false, enableRespawnScreen: true, doLimitedCrafting: false, worldState: { dimension: 0, name: 'minecraft:overworld', hashedSeed: 0, gamemode: 0, previousGamemode: 255, isDebug: false, isFlat: false, death: undefined, portalCooldown: 0, seaLevel: 63 }, enforcesSecureChat: false }); c.write('position', { teleportId: 1, x: 0, y: 100, z: 0, dx: 0, dy: 0, dz: 0, yaw: 0, pitch: 0, flags: 0 }); } catch (e) { console.log(e.message); }
    await sleep(2500);
    await reconfigure(c, 0);    // A: fast proxy, finish at once
    await sleep(800);
    await reconfigure(c, 600);  // B: slow proxy, finish after the hold window
    await sleep(800);
    // C: a third switch where the proxy blank-kicks us mid-configuration (the blockfun shape), to capture the [Trace] dump.
    c.write('start_configuration', {});
    await new Promise((r) => c.once('configuration_acknowledged', r));
    c.state = 'configuration';
    c.write('disconnect', { reason: { type: 'compound', name: '', value: { text: { type: 'string', value: ' ' } } } }); setTimeout(() => c.end(), 50);
  });
  const b = (await call('POST', '/bots', { name: 'rf', host: '127.0.0.1', port, version: '1.21.4', username: 'ReconfBot' })).body; await call('POST', `/bots/${b.id}/start`); const ses = sessions.get(b.id);
  await until(() => joins > 0 && ses.logs.some((l) => /Kicked:|Disconnected:/.test(l.msg)), 25000); await sleep(800);
  console.log(JSON.stringify(rounds.map((r) => ({ finishedAt: r.finishedAt, rec: r.rec }))));
  const logs = ses.logs.map((l) => l.msg);
  for (const [i, r] of rounds.entries()) {
    assert(r.finishedAt >= 0, `round ${i}: server never received finish_configuration; logs=` + JSON.stringify(logs.slice(-4).map((m) => m.slice(0, 160))));
    assert(r.finishedAt < 300, `round ${i}: finish_configuration reply took ` + r.finishedAt + ' ms (vanilla answers at once)');
    const bad = r.rec.filter((x) => /^(settings|custom_payload)$/.test(x.n));
    assert.equal(bad.length, 0, `round ${i}: vanilla re-sends neither brand nor client information on a reconfiguration: ` + JSON.stringify(bad));
  }
  const trace = logs.find((m) => /\[Trace\]/.test(m)) || '';
  console.log('[trace]', trace.slice(0, 400));
  if (!/>finish_configuration\[configuration\]/.test(trace)) { console.log('recent logs:', JSON.stringify(logs.slice(-10).map((m) => m.slice(0, 200)), null, 1)); }
  assert(/>finish_configuration\[configuration\]/.test(trace), 'the trace must show the finish_configuration reply actually went out in configuration state');
  assert(/phase=configuration/.test(trace), 'the blank kick arrived in the configuration phase, the trace must say so');
  assert(!logs.some((m) => /deferred/.test(m)), 'deferred (queued-then-late) packets: ' + JSON.stringify(logs.slice(-4)));
  console.log('[PASS] two reconfigurations (fast + slow finish): ack only, no brand/settings re-sent, finish answered in ' + rounds.map((r) => r.finishedAt).join(' ms and ') + ' ms');
  ses.stop(); await sleep(300); process.exit(0);
})().catch((e) => { console.log('[FAIL]', e.stack.split('\n').slice(0, 3).join(' | ')); process.exit(1); });
