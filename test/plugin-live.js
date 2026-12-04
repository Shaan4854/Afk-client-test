'use strict';
// Needs Paper 1.21.4 on 127.0.0.1:25565 with the test-only AfkTestKit plugin (scripts/ci/build-plugin.sh), console fifo MC_FIFO, server log MC_LOG.
// GUI join (real server menu), official sell macro via /sell, spawner placed by command + grinder macro kills its mobs, macro goto step, wrong/missing GUI target.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
process.env.AFK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'afkpl-'));
const sessions = require('../src/manager/sessions'), { start } = require('../src/manager/server'), { ADMIN_TOKEN } = require('../src/manager/crypto');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FIFO = process.env.MC_FIFO || '/tmp/mc/in.fifo', LOG = process.env.MC_LOG || '/tmp/mc/log.txt'; const con = (c) => fs.writeFileSync(FIFO, c + '\n', { flag: 'a' });
const logHas = (re) => re.test(fs.readFileSync(LOG, 'utf8')); const logCount = (re) => (fs.readFileSync(LOG, 'utf8').match(new RegExp(re.source, 'g')) || []).length;
const until = async (f, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await f()) return true; await sleep(400); } return false; };
(async () => {
  const s = await start(0), base = `http://127.0.0.1:${s.port}`;
  const call = async (m, p, b) => { const r = await fetch(base + '/api' + p, { method: m, headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json().catch(() => null) }; };
  const V = process.env.MC_VERSION || '1.21.4', tag = String(Date.now() % 10000);
  const join = async (name, extra) => { const b = (await call('POST', '/bots', { name, host: '127.0.0.1', port: 25565, username: name, version: V, ...extra })).body; await call('POST', `/bots/${b.id}/start`); const ses = sessions.get(b.id); assert(await until(() => ses.status.connected, 25000), name + ' did not join'); return { b, ses, inv: (op, a) => call('POST', `/bots/${b.id}/inv/${op}`, a || {}) }; };
  const stop = (x) => call('POST', `/bots/${x.b.id}/stop`);
  // 1. GUI join: the server opens a menu after join and the bot clicks "survival" by name
  const g1 = await join('MenuA' + tag, { guiJoin: [{ name: 'survival' }] });
  assert(await until(() => logHas(new RegExp('MENU-OK MenuA' + tag))), 'bot did not click through the menu'); assert(logHas(new RegExp('MENU-CLICK MenuA' + tag + ' slot=13 item=Survival')));
  console.log('[PASS] GUI join: server menu opened after join, bot clicked "Survival" (slot 13) by name'); await stop(g1);
  // 2. by slot number (the other item), proves it clicks what it is told, not just the right answer
  const g2 = await join('MenuB' + tag, { guiJoin: [{ slot: 11 }] });
  assert(await until(() => logHas(new RegExp('MENU-CLICK MenuB' + tag + ' slot=11 item=Creative')))); await sleep(1500); assert(!logHas(new RegExp('MENU-OK MenuB' + tag)));
  console.log('[PASS] GUI join by slot: clicked slot 11 (Creative) and nothing else'); await stop(g2);
  // 3. missing target: no click, no crash, bot stays connected
  const g3 = await join('MenuC' + tag, { guiJoin: [{ name: 'doesnotexist' }] });
  assert(await until(() => logHas(new RegExp('MENU-OPENED MenuC' + tag)))); await sleep(4000); assert(!logHas(new RegExp('MENU-CLICK MenuC' + tag))); assert(g3.ses.status.connected, 'bot dropped'); assert((await call('GET', '/health')).status === 200);
  console.log('[PASS] GUI join with a missing item: no click, bot stays connected, manager healthy'); await stop(g3);
  // 4. room for macros
  const name = 'Mac' + tag; const off = require('../src/official-macros');
  const sell = JSON.parse(JSON.stringify(off.find((o) => o.id === 'sell-menu').macro)); sell.trigger.everySec = 5;
  const grind = JSON.parse(JSON.stringify(off.find((o) => o.id === 'spawner-grinder').macro));
  const gt = { name: 'goto-test', trigger: { type: 'manual' }, steps: [{ type: 'goto', x: 0, y: 0, z: 0 }, { type: 'chat', text: 'goto-done' }] };
  const m = await join(name, { macros: [sell, grind, gt] }); await sleep(2000);
  con(`gamemode creative ${name}`); con('kill @e[type=!player]'); await sleep(500);
  con(`execute at ${name} run fill ~-9 ~-1 ~-9 ~9 ~6 ~9 minecraft:stone hollow`); con(`execute at ${name} run fill ~-8 ~ ~-8 ~8 ~5 ~8 minecraft:air`); con(`execute at ${name} run fill ~-8 ~-1 ~-8 ~8 ~-1 ~8 minecraft:stone`); await sleep(3000);
  const p = (await m.inv('position')).body;
  // 4a. goto step: send the bot 6 blocks away through the pathfinder
  const tx = Math.floor(p.x) + 6, tz = Math.floor(p.z), ty = Math.floor(p.y);
  const gm = (await call('PATCH', `/bots/${m.b.id}`, { macros: [sell, grind, { ...gt, steps: [{ type: 'goto', x: tx, y: ty, z: tz }, { type: 'chat', text: 'goto-done' }] }] })); assert.equal(gm.status, 200);
  // macros are read at spawn: restart the bot so the patched macros load
  await stop(m); await sleep(1500); await call('POST', `/bots/${m.b.id}/start`); assert(await until(() => m.ses.status.connected, 25000)); await sleep(2500);
  const p0 = (await m.inv('position')).body; con(`tp ${name} ${Math.floor(p.x)}.5 ${Math.floor(p.y)} ${Math.floor(p.z)}.5`); await sleep(1000);
  const tx2 = Math.floor(p.x) + 6; await call('PATCH', `/bots/${m.b.id}`, {}); // no-op, keeps the stored macros
  assert.equal((await m.inv('macroRun', { name: 'goto-test' })).status, 200);
  assert(await until(async () => Math.hypot((await m.inv('position')).body.x - (tx + 0.5), (await m.inv('position')).body.z - (tz + 0.5)) < 2.5, 30000), 'goto step did not arrive: ' + JSON.stringify((await m.inv('position')).body));
  console.log('[PASS] macro goto step: bot walked 6 blocks to the target through the pathfinder');
  // 4b. official sell macro: fill the inventory, the timer macro runs /sell all, the plugin counts it
  for (let i = 0; i < 37; i++) con(`give ${name} minecraft:cobblestone 64`); await sleep(2500);
  assert(await until(() => logHas(new RegExp('SELL ' + name + ' sold=[1-9]')), 30000), 'official sell macro did not run /sell all');
  console.log('[PASS] official "Sell menu" macro: inventory full, bot ran /sell all, the plugin sold the items');
  // 4c. spawner placed by command spawns zombies, the official grinder macro kills them
  const q = (await m.inv('position')).body, sx = Math.floor(q.x) - 4, sy = Math.floor(q.y), sz = Math.floor(q.z);
  con(`setblock ${sx} ${sy} ${sz} minecraft:spawner{RequiredPlayerRange:16s,SpawnData:{entity:{id:"minecraft:zombie"}},SpawnRange:3s,MinSpawnDelay:20s,MaxSpawnDelay:40s,SpawnCount:2s,MaxNearbyEntities:6s}`); await sleep(500);
  const zombies = async () => (await m.inv('minimap', { radius: 12 })).body.entities.filter((e) => e.name === 'zombie');
  assert(await until(async () => (await zombies()).length >= 1, 25000), 'spawner placed by command spawned no zombie');
  console.log('[PASS] spawner placed by command on the local server spawned zombies');
  // grinder: remove the spawner and its zombies, freeze one zombie 2 blocks east of the bot, aim the official macro at it, expect it dead
  con(`setblock ${sx} ${sy} ${sz} minecraft:air`); con('kill @e[type=zombie]'); await sleep(1000);
  const cx = Math.floor(q.x), cy = Math.floor(q.y), cz = Math.floor(q.z); grind.steps[0] = { type: 'look', x: cx + 2.5, y: cy + 1, z: cz + 0.5 };
  assert.equal((await call('PATCH', `/bots/${m.b.id}`, { macros: [sell, grind, gt] })).status, 200);
  await stop(m); await sleep(1500); await call('POST', `/bots/${m.b.id}/start`); assert(await until(() => m.ses.status.connected, 25000)); await sleep(2500);
  con(`gamemode creative ${name}`); con(`tp ${name} ${cx}.5 ${cy} ${cz}.5`); await sleep(1500);
  con('kill @e[type=zombie]'); await sleep(600); con(`summon zombie ${cx + 2}.5 ${cy} ${cz}.5 {NoAI:1b,Silent:1b,PersistenceRequired:1b}`); await sleep(1500);
  const near = async () => (await m.inv('minimap', { radius: 6 })).body.entities.filter((e) => e.name === 'zombie' && Math.abs(e.dx - 2) < 1.2 && Math.abs(e.dz) < 1.2).length;
  assert.equal(await near(), 1, 'frozen zombie not in place: ' + JSON.stringify((await m.inv('minimap', { radius: 6 })).body.entities));
  assert.equal((await m.inv('macroRun', { name: 'Spawner grinder' })).status, 200);
  if (!(await until(async () => (await near()) === 0, 30000))) { await m.inv('macroRun', { name: 'Spawner grinder' }); }
  assert(await until(async () => (await near()) === 0, 40000), 'official grinder macro did not kill the zombie; connected=' + m.ses.status.connected + ' logs=' + JSON.stringify(m.ses.logs.slice(-6).map((l) => l.msg.slice(0, 90))) + ' ents=' + JSON.stringify((await m.inv('minimap', { radius: 6 })).body.entities.filter((e) => e.name === 'zombie')));
  console.log('[PASS] official "Spawner grinder" macro: looked at the target and attacked until the zombie died');
  await stop(m); process.exit(0);
})().catch((e) => { console.log('[FAIL]', e.stack.split('\n').slice(0, 3).join(' | ')); process.exit(1); });
