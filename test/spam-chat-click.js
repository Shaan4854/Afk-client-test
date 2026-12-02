'use strict';
// Needs plain offline Paper on 127.0.0.1:25565. Spam timer, stored chat history, autoclicker API.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
process.env.AFK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'afksp-'));
const sessions = require('../src/manager/sessions'), { start } = require('../src/manager/server'), { ADMIN_TOKEN } = require('../src/manager/crypto');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const s = await start(0), base = `http://127.0.0.1:${s.port}`;
  const call = async (m, p, b) => { const r = await fetch(base + '/api' + p, { method: m, headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json() }; };
  for (const bad of [[{ text: '', everySec: 10 }], [{ text: 'hi', everySec: 1 }], [{ text: 'a\nb', everySec: 10 }], new Array(4).fill({ text: 'x', everySec: 10 })]) assert.equal((await call('POST', '/bots', { name: 'x', host: '127.0.0.1', username: 'SpamBad', version: '1.21.4', spam: bad })).status, 400);
  console.log('[PASS] bad spam settings rejected');
  const bot = (await call('POST', '/bots', { name: 'S', host: '127.0.0.1', port: 25565, username: 'SpamB' + (Date.now() % 1000), version: process.env.MC_VERSION || '1.21.4', spam: [{ text: 'afk-spam-test', everySec: 5, randomSec: 1 }] })).body;
  await call('POST', `/bots/${bot.id}/start`); const ses = sessions.get(bot.id);
  for (let i = 0; i < 40 && !ses.status.connected; i++) await sleep(500); assert(ses.status.connected, 'no join');
  assert.equal((await call('POST', `/bots/${bot.id}/inv/clickStart`, { button: 'left', cps: 50 })).status, 400);
  assert.equal((await call('POST', `/bots/${bot.id}/inv/clickStart`, { button: 'middle', cps: 5 })).status, 400);
  assert.equal((await call('POST', `/bots/${bot.id}/inv/clickStart`, { button: 'left', cps: 10 })).body.on, true);
  assert.equal((await call('POST', `/bots/${bot.id}/inv/clickStatus`)).body.cps, 10);
  await call('POST', `/bots/${bot.id}/inv/clickStop`); assert.equal((await call('POST', `/bots/${bot.id}/inv/clickStatus`)).body.on, false);
  console.log('[PASS] autoclicker start/stop, limits 1-20/s enforced');
  for (let i = 0; i < 40 && ses.logs.filter((l) => /\[Spam\] Sent/.test(l.msg)).length < 2; i++) await sleep(500);
  assert(ses.logs.filter((l) => /\[Spam\] Sent/.test(l.msg)).length >= 2, 'spam did not repeat');
  console.log('[PASS] spam timer sent the message repeatedly');
  await sleep(1500);
  const hist = (await call('GET', `/bots/${bot.id}/chat?limit=50`)).body;
  assert(hist.some((h) => /afk-spam-test/.test(h.line)), 'chat history missing the spam message: ' + JSON.stringify(hist).slice(0, 200));
  console.log('[PASS] chat history stored and readable via API (' + hist.length + ' lines)');
  await call('POST', `/bots/${bot.id}/stop`); process.exit(0);
})().catch((e) => { console.log('[FAIL]', e.message); process.exit(1); });
