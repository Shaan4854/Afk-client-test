'use strict';
// Needs plain offline Paper on 127.0.0.1:25565 with console fifo. Minimap + waypoints API.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
process.env.AFK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'afkmm-'));
const sessions = require('../src/manager/sessions'), { start } = require('../src/manager/server'), { ADMIN_TOKEN } = require('../src/manager/crypto');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const s = await start(0), base = `http://127.0.0.1:${s.port}`;
  const call = async (m, p, b) => { const r = await fetch(base + '/api' + p, { method: m, headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json() }; };
  const bot = (await call('POST', '/bots', { name: 'Mm', host: '127.0.0.1', port: 25565, username: 'MapB' + (Date.now() % 1000), version: process.env.MC_VERSION || '1.21.4' })).body;
  assert.equal((await call('PUT', `/bots/${bot.id}/waypoints`, { waypoints: [{ name: '<x>', x: 1, y: 2, z: 3 }] })).status, 400);
  await call('POST', `/bots/${bot.id}/start`); const ses = sessions.get(bot.id);
  for (let i = 0; i < 40 && !ses.status.connected; i++) await sleep(500); assert(ses.status.connected); await sleep(3500);
  const r = (await call('POST', `/bots/${bot.id}/inv/minimap`, { radius: 10 })).body;
  assert.equal(r.rows.length, 21); assert.equal(r.rows[0].length, 21); const known = r.rows.flat().filter(Boolean).length; assert(known > 100, 'map mostly empty: ' + known);
  console.log('[PASS] minimap 21x21 around the bot, ' + known + ' known columns, e.g. ' + r.rows[10][10]);
  const p = (await call('POST', `/bots/${bot.id}/inv/position`)).body;
  const w = (await call('PUT', `/bots/${bot.id}/waypoints`, { waypoints: [{ name: 'home', x: p.x, y: p.y, z: p.z }] })).body; assert.equal(w[0].name, 'home');
  assert.equal((await call('GET', `/bots/${bot.id}/waypoints`)).body.length, 1);
  console.log('[PASS] waypoints saved and listed; bad names rejected');
  await call('POST', `/bots/${bot.id}/stop`); process.exit(0);
})().catch((e) => { console.log('[FAIL]', e.message); process.exit(1); });
