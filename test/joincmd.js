'use strict';
// Needs a server on 127.0.0.1:25565 (offline). Join command is sent once after join, PATCH updates it.
const assert = require('assert'), os = require('os'), path = require('path'), fs = require('fs');
process.env.AFK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'afkj-'));
const sessions = require('../src/manager/sessions'), { start } = require('../src/manager/server'), { ADMIN_TOKEN } = require('../src/manager/crypto');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const s = await start(0), base = `http://127.0.0.1:${s.port}`;
  const call = async (m, p, b) => { const r = await fetch(base + '/api' + p, { method: m, headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json() }; };
  const bot = (await call('POST', '/bots', { name: 'J', host: '127.0.0.1', port: 25565, username: 'AfkJoin', version: process.env.MC_VERSION || '1.21.4', joinCommand: '/list' })).body;
  assert.equal(bot.joinCommand, '/list');
  const p = (await call('PATCH', '/bots/' + bot.id, { joinCommand: '/help', autostart: true })).body;
  assert(p.joinCommand === '/help' && p.autostart);
  await call('POST', `/bots/${bot.id}/start`);
  const ses = sessions.get(bot.id); let ok = false;
  for (let i = 0; i < 60 && !ok; i++) { await sleep(500); ok = ses.logs.some((l) => /\[Join\] Sent: \/help/.test(l.msg || '')); }
  const n = ses.logs.filter((l) => /\[Join\] Sent/.test(l.msg || '')).length;
  await call('POST', `/bots/${bot.id}/stop`);
  assert(ok, 'join command was not sent'); assert.equal(n, 1);
  console.log('[PASS] join command saved via PATCH and sent once after join');
  process.exit(0);
})().catch((e) => { console.log('[FAIL]', e.message); process.exit(1); });
