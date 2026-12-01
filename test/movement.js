'use strict';
// Needs plain offline Paper on 127.0.0.1:25565 with console fifo.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
process.env.AFK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'afkmv-'));
const sessions = require('../src/manager/sessions'), { start } = require('../src/manager/server'), { ADMIN_TOKEN } = require('../src/manager/crypto');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const s = await start(0), base = `http://127.0.0.1:${s.port}`;
  const call = async (m, p, b) => { const r = await fetch(base + '/api' + p, { method: m, headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json() }; };
  const bot = (await call('POST', '/bots', { name: 'V', host: '127.0.0.1', port: 25565, username: 'MovB' + (Date.now() % 1000), version: process.env.MC_VERSION || '1.21.4', toggles: {} })).body;
  await call('POST', `/bots/${bot.id}/start`); const ses = sessions.get(bot.id);
  for (let i = 0; i < 40 && !ses.status.connected; i++) await sleep(500); assert(ses.status.connected); await sleep(3000);
  const op = (o, b) => call('POST', `/bots/${bot.id}/inv/${o}`, b || {});
  const p0 = (await op('position')).body;
  assert.equal((await op('move', { dir: 'upward' })).status, 400); assert.equal((await op('lookAt', { yaw: 0, pitch: 200 })).status, 400);
  await op('lookAt', { yaw: 90, pitch: 0 }); await sleep(300);
  assert((await op('move', { dir: 'forward', ms: 1200 })).status === 200); await sleep(500);
  const p1 = (await op('position')).body; const d = Math.hypot(p1.x - p0.x, p1.z - p0.z);
  assert(d > 2, 'did not walk (moved ' + d.toFixed(2) + ')'); console.log('[PASS] look + walk forward 1.2 s moved ' + d.toFixed(1) + ' blocks');
  assert.equal((await op('move', { dir: 'sneak', on: true })).body.sneak, true); assert.equal((await op('position')).body.sneaking, true); await op('move', { dir: 'sneak', on: false });
  console.log('[PASS] sneak toggle');
  const tx = p1.x + 6, tz = p1.z; const g = await op('goto', { x: tx, y: p1.y, z: tz }); assert.equal(g.status, 200, JSON.stringify(g.body));
  let near = false; for (let i = 0; i < 40 && !near; i++) { await sleep(500); const p = (await op('position')).body; near = Math.hypot(p.x - tx, p.z - tz) < 3; }
  assert(near, 'pathfinding did not arrive'); console.log('[PASS] pathfinding goto reached the target');
  await op('stopGoto'); await call('POST', `/bots/${bot.id}/stop`); process.exit(0);
})().catch((e) => { console.log('[FAIL]', e.message); process.exit(1); });
