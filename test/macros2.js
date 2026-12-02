'use strict';
// Needs plain offline Paper on 127.0.0.1:25565 with console fifo. Macro extras: set/templating, if, forEach, runMacro, official macros.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
process.env.AFK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'afkm2-'));
const sessions = require('../src/manager/sessions'), { start } = require('../src/manager/server'), { ADMIN_TOKEN } = require('../src/manager/crypto');
const macros = require('../src/macros'), official = require('../src/official-macros');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FIFO = process.env.MC_FIFO || '/tmp/mc/in.fifo'; const con = async (c) => { fs.writeFileSync(FIFO, c + '\n', { flag: 'a' }); await sleep(500); };
for (const o of official) macros.validate([o.macro]);
assert.throws(() => macros.validate([{ name: 'x', trigger: { type: 'manual' }, steps: [{ type: 'set', var: 'a b', value: '1' }] }]));
assert.throws(() => macros.validate([{ name: 'x', trigger: { type: 'manual' }, steps: [{ type: 'if', cond: { type: 'shell' }, then: [{ type: 'jump' }] }] }]));
console.log('[PASS] all ' + official.length + ' official macros validate; bad variable names and conditions rejected');
(async () => {
  const s = await start(0), base = `http://127.0.0.1:${s.port}`;
  const call = async (m, p, b) => { const r = await fetch(base + '/api' + p, { method: m, headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json() }; };
  assert((await call('GET', '/official-macros')).body.length >= 4);
  const defs = [
    { name: 'sub', trigger: { type: 'manual' }, steps: [{ type: 'chat', text: 'sub-sees-{{who}}' }] },
    { name: 'main', trigger: { type: 'manual' }, steps: [{ type: 'set', var: 'who', value: 'alice' }, { type: 'chat', text: 'hi {{who}}' }, { type: 'runMacro', name: 'sub' },
      { type: 'if', cond: { type: 'var_equals', var: 'who', value: 'alice' }, then: [{ type: 'chat', text: 'branch-then' }], else: [{ type: 'chat', text: 'branch-else' }] },
      { type: 'if', cond: { type: 'has_item', name: 'diamond', min: 3 }, then: [{ type: 'chat', text: 'has-diamonds' }], else: [{ type: 'chat', text: 'no-diamonds' }] },
      { type: 'forEachItem', steps: [{ type: 'chat', text: 'item-{{item}}-{{count}}' }, { type: 'wait', sec: 0.3 }] }] }];
  const bot = (await call('POST', '/bots', { name: 'M2', host: '127.0.0.1', port: 25565, username: 'Mac2B' + (Date.now() % 1000), version: process.env.MC_VERSION || '1.21.4', macros: defs })).body;
  await call('POST', `/bots/${bot.id}/start`); const ses = sessions.get(bot.id);
  for (let i = 0; i < 40 && !ses.status.connected; i++) await sleep(500); assert(ses.status.connected); await sleep(3000);
  await con('gamemode survival ' + bot.username); await con('clear ' + bot.username); await con('give ' + bot.username + ' diamond 5'); await sleep(800);
  const seen = (re) => ses.logs.filter((l) => re.test(l.msg)).length;
  assert.equal((await call('POST', `/bots/${bot.id}/inv/macroRun`, { name: 'main' })).status, 200);
  for (let i = 0; i < 20 && !seen(/macro main: finished|\[Macro\] main: finished/); i++) await sleep(500);
  for (const re of [/<.*> hi alice/, /<.*> sub-sees-alice/, /<.*> branch-then/, /<.*> has-diamonds/, /<.*> item-diamond-5/]) assert(seen(re), 'missing ' + re);
  assert(!seen(/branch-else|no-diamonds/));
  console.log('[PASS] variables + {{templating}}, runMacro shares variables, if/else on var and inventory, forEachItem (diamond x5)');
  await call('POST', `/bots/${bot.id}/stop`); process.exit(0);
})().catch((e) => { console.log('[FAIL]', e.message); process.exit(1); });
