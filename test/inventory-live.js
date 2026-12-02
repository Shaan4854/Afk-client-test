'use strict';
// Needs plain offline Paper on 127.0.0.1:25565 with console fifo MC_FIFO (default /tmp/mc/in.fifo).
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
process.env.AFK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'afki-'));
const sessions = require('../src/manager/sessions'), { start } = require('../src/manager/server'), { ADMIN_TOKEN } = require('../src/manager/crypto');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FIFO = process.env.MC_FIFO || '/tmp/mc/in.fifo'; const con = async (c) => { fs.writeFileSync(FIFO, c + '\n', { flag: 'a' }); await sleep(600); };
(async () => {
  const s = await start(0), base = `http://127.0.0.1:${s.port}`;
  const call = async (m, p, b) => { const r = await fetch(base + '/api' + p, { method: m, headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json() }; };
  const bot = (await call('POST', '/bots', { name: 'I', host: '127.0.0.1', port: 25565, username: 'InvB' + (Date.now() % 1000), version: process.env.MC_VERSION || '1.21.4' })).body;
  await call('POST', `/bots/${bot.id}/start`); const ses = sessions.get(bot.id);
  for (let i = 0; i < 40 && !ses.status.connected; i++) await sleep(500); assert(ses.status.connected, 'no join'); await sleep(2500);
  const inv = (op, b) => call('POST', `/bots/${bot.id}/inv/${op}`, b);
  await con('gamemode survival ' + bot.username + ''); await con('clear ' + bot.username + '');
  await con('give ' + bot.username + ' diamond 5'); await con('give ' + bot.username + ' iron_helmet 1'); await con('give ' + bot.username + ' oak_log 4'); await sleep(800);
  let r = (await inv('inventory')).body; const d = r.items.find((x) => x.name === 'diamond');
  assert(d && d.count === 5, 'diamond not in inventory view'); assert(ses.status.inventory && ses.status.inventory.items.length >= 3, 'live inventory status missing');
  console.log('[PASS] inventory view (API + live status) shows items given on the server');
  const helmet = r.items.find((x) => x.name === 'iron_helmet'); r = await inv('equip', { slot: helmet.slot, dest: 'head' }); assert.equal(r.status, 200, JSON.stringify(r.body)); await sleep(500);
  r = (await inv('inventory')).body; assert(r.armor.head && r.armor.head.name === 'iron_helmet', 'helmet not equipped');
  console.log('[PASS] equip: iron helmet moved to the head slot');
  const d2 = r.items.find((x) => x.name === 'diamond'); r = await inv('drop', { slot: d2.slot, count: 2 }); assert.equal(r.status, 200, JSON.stringify(r.body)); await sleep(600);
  r = (await inv('inventory')).body; assert.equal(r.items.find((x) => x.name === 'diamond').count, 3);
  console.log('[PASS] drop: 5 diamonds -> 3 after dropping 2');
  const log = r.items.find((x) => x.name === 'oak_log'); r = await inv('craft', { item: 'oak_planks', count: 1 }); assert.equal(r.status, 200, JSON.stringify(r.body)); await sleep(500);
  assert((await inv('inventory')).body.items.some((x) => x.name === 'oak_planks'), 'no planks after craft');
  console.log('[PASS] craft: oak_planks from logs (2x2)');
  assert.equal((await inv('equip', { slot: 'x' })).status, 400); assert.equal((await inv('rm -rf')).status, 400);
  // chest
  await con('execute at ' + bot.username + ' run setblock ~2 ~ ~ chest'); await con('execute at ' + bot.username + ' run item replace block ~2 ~ ~ container.0 with emerald 7'); await sleep(1500);
  r = await inv('openChest', {}); assert.equal(r.status, 200, JSON.stringify(r.body)); assert(r.body.slots.some((x) => x.name === 'emerald' && x.count === 7), 'emerald not in chest view');
  const es = r.body.slots.find((x) => x.name === 'emerald').slot;
  r = await inv('click', { slot: es, mode: 1 }); assert.equal(r.status, 200, JSON.stringify(r.body)); await sleep(600);
  await inv('closeWindow'); const em = (await inv('inventory')).body.items.find((x) => x.name === 'emerald'); assert(em && em.count === 7, 'shift-click did not move emeralds');
  console.log('[PASS] chest: opened, listed 7 emeralds, shift-click moved them to the inventory');
  // villager
  await con('execute at ' + bot.username + ' run summon villager ~ ~ ~3 {NoAI:1b,VillagerData:{profession:"minecraft:farmer",level:2,type:"minecraft:plains"},Offers:{Recipes:[{buy:{id:"minecraft:emerald",count:2},sell:{id:"minecraft:bread",count:3},maxUses:99}]}}'); await sleep(1500);
  r = await inv('openVillager'); assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.trades[0].get.name, 'bread');
  r = await inv('trade', { index: 0 });  assert.equal(r.status, 200, JSON.stringify(r.body)); await sleep(1500); await inv('closeWindow'); await sleep(800);
  const fin = (await inv('inventory')).body.items; const bread = fin.find((x) => x.name === 'bread'), em2 = fin.find((x) => x.name === 'emerald');
  assert(bread && bread.count === 9 && (!em2 || em2.count <= 1), 'trade result wrong: ' + JSON.stringify({ bread, em2 }));
  console.log('[PASS] villager trade (repeat like shift-click): 7 emeralds -> 9 bread (3 trades), at most 1 emerald left');
  await call('POST', `/bots/${bot.id}/stop`); process.exit(0);
})().catch((e) => { console.log('[FAIL]', e.message); process.exit(1); });
