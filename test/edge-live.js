'use strict';
// Needs plain offline Paper 1.21.4 on 127.0.0.1:25565. Negative tests on a live bot: missing chest, bad ops, self-recursive macro is bounded, manager survives.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
process.env.AFK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'afke-'));
const sessions = require('../src/manager/sessions'), { start } = require('../src/manager/server'), { ADMIN_TOKEN } = require('../src/manager/crypto');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const s = await start(0), base = `http://127.0.0.1:${s.port}`;
  const call = async (m, p, b) => { const r = await fetch(base + '/api' + p, { method: m, headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json().catch(() => null) }; };
  const loop = { name: 'loop', trigger: { type: 'manual' }, steps: [{ type: 'chat', text: 'recur-tick' }, { type: 'runMacro', name: 'loop' }] };
  const bot = (await call('POST', '/bots', { name: 'E', host: '127.0.0.1', port: 25565, username: 'EdgeB' + (Date.now() % 1000), version: process.env.MC_VERSION || '1.21.4', macros: [loop] })).body;
  // ops before the bot is connected must fail cleanly
  assert.equal((await call('POST', `/bots/${bot.id}/inv/inventory`)).status, 400);
  assert.equal((await call('POST', `/bots/${bot.id}/inv/nope`)).status, 400);
  console.log('[PASS] ops on a bot that is not connected return 400; unknown op returns 400');
  await call('POST', `/bots/${bot.id}/start`); const ses = sessions.get(bot.id);
  for (let i = 0; i < 40 && !ses.status.connected; i++) await sleep(500); assert(ses.status.connected, 'no join');
  await sleep(1500);
  for (const [op, body] of [['openChest', { x: 0, y: 0, z: 0 }], ['openChest', {}], ['equip', { slot: 999, dest: 'head' }], ['equip', { slot: 'x' }], ['drop', { slot: -5 }], ['click', { slot: 9999 }], ['trade', { index: 99 }], ['goto', { x: 'a', y: 1, z: 2 }], ['lookAt', {}], ['minimap', { radius: 100000 }]]) {
    const r = await call('POST', `/bots/${bot.id}/inv/${op}`, body); assert([200, 400].includes(r.status), `${op} gave ${r.status}`);
  }
  assert((await call('GET', '/health')).status === 200 && ses.status.connected, 'bot or manager died');
  console.log('[PASS] missing chest, bad slots, bad trade, bad goto, huge minimap radius: clean 200/400, bot stays connected');
  const seen = (re) => ses.logs.filter((l) => re.test(l.msg)).length;
  assert.equal((await call('POST', `/bots/${bot.id}/inv/macroRun`, { name: 'loop' })).status, 200); await sleep(4000);
  const ticks = seen(/<.*> recur-tick/); assert(ticks >= 1 && ticks <= 5, 'recursion not bounded: ' + ticks);
  assert(seen(/nesting too deep/) >= 1, 'no depth-cap log');
  console.log(`[PASS] self-recursive macro stops at the depth cap (${ticks} runs)`);
  assert(ses.status.connected); await call('POST', `/bots/${bot.id}/stop`);
  assert.equal((await call('DELETE', `/bots/${bot.id}`)).status, 200); assert.equal((await call('POST', `/bots/${bot.id}/start`)).status === 200, false);
  console.log('[PASS] stop, delete, then start on a deleted bot is refused');
  process.exit(0);
})().catch((e) => { console.log('[FAIL]', e.message); process.exit(1); });
