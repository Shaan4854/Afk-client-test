'use strict';
// Needs plain offline Paper on 127.0.0.1:25565 with console fifo MC_FIFO (default /tmp/mc/in.fifo).
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
process.env.AFK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'afkm-'));
const sessions = require('../src/manager/sessions'), { start } = require('../src/manager/server'), { ADMIN_TOKEN } = require('../src/manager/crypto');
const macros = require('../src/macros');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FIFO = process.env.MC_FIFO || '/tmp/mc/in.fifo'; const con = (c) => fs.writeFileSync(FIFO, c + '\n', { flag: 'a' });
// validation
for (const bad of [[{ name: 'a', trigger: { type: 'evil' }, steps: [{ type: 'wait', sec: 1 }] }], [{ name: 'a', trigger: { type: 'join' }, steps: [{ type: 'exec', cmd: 'rm' }] }], [{ name: 'a', trigger: { type: 'join' }, steps: [{ type: 'chat', text: 'a\nb' }] }], [{ name: 'a', trigger: { type: 'join' }, steps: [{ type: 'repeat', times: 2, steps: [{ type: 'repeat', times: 2, steps: [{ type: 'repeat', times: 2, steps: [{ type: 'repeat', times: 2, steps: [{ type: 'jump' }] }] }] }] }] }], new Array(11).fill({ name: 'a', trigger: { type: 'join' }, steps: [{ type: 'jump' }] })]) assert.throws(() => macros.validate(bad));
console.log('[PASS] macro validation rejects bad triggers, unknown steps, newlines, deep nesting, too many macros');
(async () => {
  const s = await start(0), base = `http://127.0.0.1:${s.port}`;
  const call = async (m, p, b) => { const r = await fetch(base + '/api' + p, { method: m, headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json() }; };
  const defs = [
    { name: 'hello', trigger: { type: 'join' }, steps: [{ type: 'wait', sec: 1 }, { type: 'chat', text: 'macro-hello' }, { type: 'repeat', times: 2, steps: [{ type: 'chat', text: 'macro-rep' }, { type: 'wait', sec: 0.5 }] }, { type: 'chat', text: 'macro-done' }] },
    { name: 'pong', trigger: { type: 'chat', match: 'trigger-ping' }, steps: [{ type: 'chat', text: 'macro-pong' }] },
    { name: 'tick', trigger: { type: 'timer', everySec: 5 }, steps: [{ type: 'jump' }, { type: 'chat', text: 'macro-timer' }] },
    { name: 'manual1', trigger: { type: 'manual' }, steps: [{ type: 'sneak', on: true }, { type: 'chat', text: 'macro-manual' }, { type: 'sneak', on: false }] }];
  const bot = (await call('POST', '/bots', { name: 'M', host: '127.0.0.1', port: 25565, username: 'MacB' + (Date.now() % 1000), version: process.env.MC_VERSION || '1.21.4', macros: defs })).body;
  assert.equal(bot.macros.length, 4);
  await call('POST', `/bots/${bot.id}/start`); const ses = sessions.get(bot.id);
  const seen = (re) => ses.logs.filter((l) => re.test(l.msg)).length;
  for (let i = 0; i < 40 && !ses.status.connected; i++) await sleep(500); assert(ses.status.connected, 'no join');
  for (let i = 0; i < 30 && !seen(/\[Macro\] hello: finished/); i++) await sleep(500);
  assert(seen(/\[Macro\] hello: finished/), 'join macro did not finish'); assert.equal(seen(/<.*> macro-rep/), 2, 'repeat count wrong'); assert(seen(/<.*> macro-done/));
  console.log('[PASS] join macro ran: chat, wait, repeat x2, chat');
  con('say trigger-ping'); await sleep(2500); assert(seen(/<.*> macro-pong/) >= 1, 'chat trigger did not fire');
  console.log('[PASS] chat-trigger macro fired on a matching server message');
  for (let i = 0; i < 30 && !seen(/<.*> macro-timer/); i++) await sleep(500); assert(seen(/<.*> macro-timer/), 'timer macro did not fire');
  console.log('[PASS] timer macro fired');
  assert.equal((await call('POST', `/bots/${bot.id}/inv/macroRun`, { name: 'manual1' })).status, 200); await sleep(1500); assert(seen(/<.*> macro-manual/), 'manual run failed');
  assert.equal((await call('POST', `/bots/${bot.id}/inv/macroRun`, { name: 'nope' })).status, 400);
  console.log('[PASS] manual run via API works, unknown macro rejected');
  await call('POST', `/bots/${bot.id}/stop`); process.exit(0);
})().catch((e) => { console.log('[FAIL]', e.message); process.exit(1); });
