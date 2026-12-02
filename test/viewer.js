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
  const r = await fetch(`http://127.0.0.1:${ses.status.viewerPort}/`); assert.equal(r.status, 200); const pageHtml = await r.text(); assert(/html/i.test(pageHtml)); assert(pageHtml.includes('id="afk-fps"') && pageHtml.includes('index.js'), 'FPS counter missing from the 3D page');
  const nonLoop = Object.values(os.networkInterfaces()).flat().find((i) => i && !i.internal && i.family === 'IPv4');
  if (nonLoop) { let reached = true; try { await fetch(`http://${nonLoop.address}:${ses.status.viewerPort}/`, { signal: AbortSignal.timeout(2000) }); } catch { reached = false; } assert(!reached, 'viewer reachable from the network'); }
  console.log('[PASS] 3D viewer page served on 127.0.0.1:' + ses.status.viewerPort + ' (loopback only)');
  const tr = async (on) => (await call('POST', `/bots/${bot.id}/inv/tracers`, { on })).status;
  assert.equal(await tr(true), 200); await sleep(1500); assert.equal(await tr(false), 200); assert.equal(await tr(true), 200); assert.equal(await tr(false), 200);
  console.log('[PASS] tracers toggle on and off with the 3D view running');
  // free-fly camera: a real socket.io client (the same protocol the page uses) must receive camera position packets that follow our moves
  const { io } = require('socket.io-client'); const sock = io(`http://127.0.0.1:${ses.status.viewerPort}`, { path: '/socket.io', transports: ['websocket'] }); const pk = [];
  sock.on('position', (p) => pk.push(p)); for (let i = 0; i < 20 && !sock.connected; i++) await sleep(250); assert(sock.connected, 'viewer socket did not connect');
  const fc = async (a) => (await call('POST', `/bots/${bot.id}/inv/freecam`, a)); const f0 = (await fc({ on: true })).body; assert.equal(f0.on, true);
  const f1 = (await fc({ on: true, forward: 5, up: 3, yaw: 90, pitch: -20 })).body; await sleep(800);
  assert(Math.abs(f1.y - f0.y - 3) < 0.01, 'up did not move the camera'); assert(Math.hypot(f1.x - f0.x, f1.z - f0.z) > 4.9, 'forward did not move the camera'); assert(Math.abs(f1.yaw - f0.yaw - 90) < 0.2);
  const last = pk[pk.length - 1]; assert(last && last.pitch !== undefined && Math.abs(last.pos.y - f1.y) < 0.01, 'client got no camera packet: ' + JSON.stringify(last));
  assert.equal((await fc({ on: true, forward: 'x' })).status, 200); assert.equal((await fc({ on: false })).body.on, false);
  sock.close(); console.log(`[PASS] free-fly camera: moved ${Math.hypot(f1.x - f0.x, f1.z - f0.z).toFixed(1)} blocks, up 3, turned 90 degrees, and the 3D page's socket received the camera packets`);
  await call('POST', `/bots/${bot.id}/stop`); process.exit(0);
})().catch((e) => { console.log('[FAIL]', e.message); process.exit(1); });
