'use strict';
// Needs plain offline Paper 1.21.4 on 127.0.0.1:25565 with console fifo MC_FIFO (default /tmp/mc/in.fifo).
// WASD control, mouse look + click, tracers, schematic export (round trip), community macro share codes, spawner official macros.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
process.env.AFK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'afkf3-'));
const sessions = require('../src/manager/sessions'), { start } = require('../src/manager/server'), { ADMIN_TOKEN } = require('../src/manager/crypto');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FIFO = process.env.MC_FIFO || '/tmp/mc/in.fifo'; const con = (c) => fs.writeFileSync(FIFO, c + '\n', { flag: 'a' });
(async () => {
  const s = await start(0), base = `http://127.0.0.1:${s.port}`;
  const call = async (m, p, b) => { const r = await fetch(base + '/api' + p, { method: m, headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json().catch(() => null) }; };
  const name = 'F3' + (Date.now() % 10000);
  const bot = (await call('POST', '/bots', { name: 'F3', host: '127.0.0.1', port: 25565, username: name, version: process.env.MC_VERSION || '1.21.4' })).body;
  await call('POST', `/bots/${bot.id}/start`); const ses = sessions.get(bot.id);
  for (let i = 0; i < 40 && !ses.status.connected; i++) await sleep(500); assert(ses.status.connected, 'no join'); await sleep(2000); con('kill @e[type=!player]'); await sleep(500);
  // a closed stone room around the bot: no water, no hostile mobs wandering in, same spot on every machine
  con(`execute at ${name} run fill ~-4 ~-1 ~-4 ~4 ~5 ~4 minecraft:stone hollow`); con(`execute at ${name} run fill ~-3 ~ ~-3 ~3 ~4 ~3 minecraft:air`); con(`execute at ${name} run fill ~-3 ~-1 ~-3 ~3 ~-1 ~3 minecraft:stone`); await sleep(2500);
  const inv = (op, b) => call('POST', `/bots/${bot.id}/inv/${op}`, b || {});
  // tracers without 3D view is a clean 400
  assert.equal((await inv('tracers', { on: true })).status, 400);
  // WASD
  let moved = 0, usedKey = '';
  for (const key of ['forward', 'back', 'left', 'right']) { // the test world has leftover structures from other tests, so try each direction until one is free
    const p0 = (await inv('position')).body; await inv('lookAt', { yaw: 0, pitch: 0 }); usedKey = key;
    const t0 = Date.now(); while (Date.now() - t0 < 1500) { const cr = await inv('control', { key, on: true }); assert.equal(cr.status, 200, JSON.stringify(cr.body)); await sleep(300); }
    await inv('control', { key, on: false }); await sleep(500); const p1 = (await inv('position')).body; moved = Math.hypot(p1.x - p0.x, p1.z - p0.z); if (moved > 1) break;
  }
  assert(moved > 1, 'bot did not move in any direction, moved ' + moved);
  console.log(`[PASS] WASD: holding ${usedKey} moved the bot ${moved.toFixed(1)} blocks`);
  await inv('control', { key: usedKey, on: true }); await sleep(3500); const p2 = (await inv('position')).body, p3 = (await sleep(800), (await inv('position')).body);
  assert(Math.hypot(p3.x - p2.x, p3.z - p2.z) < 0.3, 'failsafe did not stop the bot: ' + JSON.stringify([p2, p3])); console.log('[PASS] WASD failsafe: keys release by themselves 2 s after the last command');
  assert.equal((await inv('control', { key: 'fly' })).status, 400);
  // mouse look
  const y0 = (await inv('lookDelta', { dx: 0, dy: 0 })).body.yaw, y1 = (await inv('lookDelta', { dx: 30, dy: 0 })).body.yaw; assert(Math.abs(((y1 - y0 + 540) % 360) - 180) > 10, `yaw ${y0} -> ${y1}`);
  assert.equal((await inv('lookDelta', { dx: 'a', dy: 0 })).status, 400); assert.equal((await inv('mouse', { button: 'middle' })).status, 400);
  console.log('[PASS] mouse look turns the bot, junk rejected');
  // mouse click hits a mob in front (also proves the left-click path of the autoclicker, which uses the same call)
  con('kill @e[type=!player]'); await sleep(800); await inv('lookDelta', { dx: 0, dy: 0 }); const pr = (await inv('position')).body;
  con(`execute at ${name} positioned ^ ^1.3 ^2 run summon chicken ~ ~ ~ {NoAI:1b,Silent:1b}`); await sleep(1500);
  const chickens = async () => (await inv('minimap', { radius: 10 })).body.entities.filter((e) => e.name === 'chicken').length;
  const before = await chickens(); assert(before >= 1, 'chicken not visible to the bot (entities: ' + JSON.stringify((await inv('minimap', { radius: 10 })).body.entities) + ')');
  let hits = 0;
  const ch = (await inv('minimap', { radius: 10 })).body.entities.find((e) => e.name === 'chicken'); const yawDeg = Math.atan2(-ch.dx, -ch.dz) * 180 / Math.PI;
  for (const pitch of [0, 15, 30, -15, 45, -30, 0, 20, 10, 5, 25, 35, -5, -10, -20, 40, 50, 60]) { const c2 = (await inv('minimap', { radius: 10 })).body.entities.find((e) => e.name === 'chicken'); if (!c2) break; await inv('lookAt', { yaw: Math.atan2(-c2.dx, -c2.dz) * 180 / Math.PI, pitch }); for (let i = 0; i < 6 && (await chickens()) >= before; i++) { const r = await inv('mouse', { button: 'left' }); if (r.body && r.body.hit) hits++; await sleep(700); } if (hits || (await chickens()) < before) break; }
  assert(hits >= 1, 'no click landed on the mob: ' + JSON.stringify([(await inv('minimap', { radius: 10 })).body.entities, (await inv('position')).body, y1])); await sleep(1500); for (let i = 0; i < 14 && (await chickens()) >= before; i++) { const c3 = (await inv('minimap', { radius: 10 })).body.entities.find((e) => e.name === 'chicken'); if (!c3) break; await inv('lookAt', { yaw: Math.atan2(-c3.dx, -c3.dz) * 180 / Math.PI, pitch: [0, 15, 30, -15, 45][i % 5] }); const r = await inv('mouse', { button: 'left' }); if (r.body && r.body.hit) hits++; await sleep(900); } await sleep(800); assert((await chickens()) < before, 'mob still alive after ' + hits + ' hits');
  console.log(`[PASS] mouse left click attacked the mob in front: ${hits} hits, mob gone`);
  // schematic round trip
  const q = (await inv('position')).body, bx = Math.floor(q.x) + 2, by = Math.floor(q.y), bz = Math.floor(q.z) + 2;
  con(`fill ${bx} ${by} ${bz} ${bx + 2} ${by + 1} ${bz + 2} minecraft:oak_planks`); con(`setblock ${bx + 1} ${by + 1} ${bz + 1} minecraft:oak_log[axis=x]`); await sleep(1500);
  const r = (await inv('schematic', { x1: bx, y1: by, z1: bz, x2: bx + 2, y2: by + 1, z2: bz + 2 })).body; assert(r && r.base64, 'no schematic: ' + JSON.stringify(r));
  const sch = require('../src/schematic'); const o = await sch.parse(zlibGunzip(Buffer.from(r.base64, 'base64')));
  assert.equal(o.Width, 3); assert.equal(o.Height, 2); assert.equal(o.Length, 3); assert.equal(o.Version, 2);
  const keys = Object.keys(o.Palette); assert(keys.includes('minecraft:oak_planks'), 'palette ' + keys); assert(keys.some((k) => k.startsWith('minecraft:oak_log[axis=x')), 'log state missing: ' + keys);
  assert.equal(o.BlockData.length, 18); console.log(`[PASS] schematic export: 3x2x3 region round-trips as Sponge v2, palette ${keys.length}: ${keys.join(', ')}`);
  assert.equal((await inv('schematic', { x1: 0, y1: 0, z1: 0, x2: 1000, y2: 100, z2: 1000 })).status, 400); assert.equal((await inv('schematic', { x1: 'a' })).status, 400);
  console.log('[PASS] schematic: oversized and invalid regions rejected');
  await call('POST', `/bots/${bot.id}/stop`);
  // community macros
  const com = require('../src/community'), off = require('../src/official-macros');
  const code = com.encode(off[0].macro); assert.equal(com.decode(code).name, off[0].macro.name);
  for (const badc of ['', 'afkmacro1:', 'afkmacro1:%%%', 'xx:' + code.slice(10), 'afkmacro1:' + Buffer.from('{"format":"afk-macro-v1","macro":{"name":"x","trigger":{"type":"evil"},"steps":[]}}').toString('base64url'), 'afkmacro1:' + 'A'.repeat(50000)]) assert.throws(() => com.decode(badc));
  const ex = await call('POST', '/macros/export', { macro: off[1].macro }), im = await call('POST', '/macros/import', { code: ex.body.code }); assert.equal(im.body.macro.name, off[1].macro.name);
  assert.equal((await call('POST', '/macros/import', { code: 'junk' })).status, 400); assert((await call('GET', '/community-macros')).body.length >= 1);
  console.log('[PASS] community macros: export/import round trip via API, tampered or invalid codes rejected, library lists the bundled macro');
  const spawner = off.filter((o) => /^spawner/.test(o.id)); assert(spawner.length >= 3); spawner.forEach((o) => require('../src/macros').validate([o.macro]));
  console.log(`[PASS] ${spawner.length} spawner-farm official macros validate`);
  process.exit(0);
})().catch((e) => { console.log('[FAIL]', e.stack.split('\n').slice(0, 3).join(' | ')); process.exit(1); });
function zlibGunzip(b) { return require('zlib').gunzipSync(b); }
