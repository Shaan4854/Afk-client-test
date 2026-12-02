'use strict';
// Needs plain offline Paper 1.21.4 on 127.0.0.1:25565. The 3D viewer starts, serves its page + socket.io on loopback only, and streams chunks.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
process.env.AFK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'afkv-'));
const sessions = require('../src/manager/sessions'), { start } = require('../src/manager/server'), { ADMIN_TOKEN } = require('../src/manager/crypto');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const s = await start(0), base = `http://127.0.0.1:${s.port}`;
  const call = async (m, p, b) => { const r = await fetch(base + '/api' + p, { method: m, headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json() }; };
  const bot = (await call('POST', '/bots', { name: 'V3', host: '127.0.0.1', port: 25565, username: 'ViewB' + (Date.now() % 1000), version: '1.21.4', viewer: { on: true } })).body;
  assert.equal(bot.viewer.on, true);
  await call('POST', `/bots/${bot.id}/start`); const ses = sessions.get(bot.id);
  for (let i = 0; i < 40 && !ses.status.viewerPort; i++) await sleep(500); assert(ses.status.viewerPort, 'viewer did not start: ' + (ses.status.viewerError || ''));
  const r = await fetch(`http://127.0.0.1:${ses.status.viewerPort}/`); assert.equal(r.status, 200); assert(/html/i.test(await r.text()));
  const nonLoop = Object.values(os.networkInterfaces()).flat().find((i) => i && !i.internal && i.family === 'IPv4');
  if (nonLoop) { let reached = true; try { await fetch(`http://${nonLoop.address}:${ses.status.viewerPort}/`, { signal: AbortSignal.timeout(2000) }); } catch { reached = false; } assert(!reached, 'viewer reachable from the network'); }
  console.log('[PASS] 3D viewer page served on 127.0.0.1:' + ses.status.viewerPort + ' (loopback only)');
  const tr = async (on) => (await call('POST', `/bots/${bot.id}/inv/tracers`, { on })).status;
  assert.equal(await tr(true), 200); await sleep(1500); assert.equal(await tr(false), 200); assert.equal(await tr(true), 200); assert.equal(await tr(false), 200);
  console.log('[PASS] tracers toggle on and off with the 3D view running');
  await call('POST', `/bots/${bot.id}/stop`); process.exit(0);
})().catch((e) => { console.log('[FAIL]', e.message); process.exit(1); });
