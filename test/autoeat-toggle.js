'use strict';
// Needs plain offline Paper with console fifo. Toggle API persists + live auto-eat eats bread when hungry, and stops when switched off.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
process.env.AFK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'afkae-'));
const sessions = require('../src/manager/sessions'), { start } = require('../src/manager/server'), { ADMIN_TOKEN } = require('../src/manager/crypto');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FIFO = process.env.MC_FIFO || '/tmp/mc/in.fifo'; const con = async (c) => { fs.writeFileSync(FIFO, c + '\n', { flag: 'a' }); await sleep(500); };
(async () => {
  const s = await start(0), base = `http://127.0.0.1:${s.port}`;
  const call = async (m, p, b) => { const r = await fetch(base + '/api' + p, { method: m, headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json() }; };
  const bot = (await call('POST', '/bots', { name: 'E', host: '127.0.0.1', port: 25565, username: 'EatB' + (Date.now() % 1000), version: process.env.MC_VERSION || '1.21.4' })).body;
  assert.equal((await call('POST', `/bots/${bot.id}/toggle`, { key: 'hack', value: true })).status, 400);
  assert.equal((await call('POST', `/bots/${bot.id}/toggle`, { key: 'autoEatEnabled', value: 'yes' })).status, 400);
  await call('POST', `/bots/${bot.id}/start`); const ses = sessions.get(bot.id);
  for (let i = 0; i < 40 && !ses.status.connected; i++) await sleep(500); assert(ses.status.connected); await sleep(3000);
  const inv = (op, b) => call('POST', `/bots/${bot.id}/inv/${op}`, b);
  const bread = async () => ((await inv('inventory')).body.items.find((x) => x.name === 'bread') || { count: 0 }).count;
  assert.equal((await call('POST', `/bots/${bot.id}/toggle`, { key: 'autoEatEnabled', value: false })).status, 200); await sleep(800);
  assert.equal(ses.toggles.autoEatEnabled, false); assert.equal(require('../src/manager/db').getToggles(bot.id).autoEatEnabled, false);
  console.log('[PASS] toggle API: validated, applied to the running bot, persisted');
  await con('gamemode survival ' + bot.username); await con('clear ' + bot.username); await con('give ' + bot.username + ' bread 10'); await sleep(600);
  await con('effect give ' + bot.username + ' minecraft:hunger 25 120'); await sleep(14000);
  const off = await bread(); assert.equal(off, 10, 'ate while auto-eat was OFF (bread ' + off + ')');
  console.log('[PASS] auto-eat OFF: hungry bot did not eat');
  await call('POST', `/bots/${bot.id}/toggle`, { key: 'autoEatEnabled', value: true });
  let ate = false; for (let i = 0; i < 40 && !ate; i++) { await sleep(1000); ate = (await bread()) < 10; }
  assert(ate, 'auto-eat ON but bot did not eat'); console.log('[PASS] auto-eat ON: bot ate bread when hungry (bread 10 -> ' + (await bread()) + ')');
  await call('POST', `/bots/${bot.id}/stop`); process.exit(0);
})().catch((e) => { console.log('[FAIL]', e.message); process.exit(1); });
