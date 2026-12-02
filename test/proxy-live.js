'use strict';
// Needs a plain offline server on 127.0.0.1:25565. A bot with a proxy must reach it THROUGH a local SOCKS5 proxy.
const assert = require('assert'), net = require('net'), fs = require('fs'), os = require('os'), path = require('path');
process.env.AFK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'afkpx-'));
const sessions = require('../src/manager/sessions'), { start } = require('../src/manager/server'), { ADMIN_TOKEN } = require('../src/manager/crypto');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let hits = 0;
const socks = net.createServer((c) => c.once('data', () => { c.write(Buffer.from([5, 0])); c.once('data', (r) => { const hl = r[4], port = r.readUInt16BE(5 + hl); hits++; const up = net.connect(port, '127.0.0.1', () => { c.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0])); c.pipe(up); up.pipe(c); }); up.on('error', () => c.destroy()); }); })).listen(0, '127.0.0.1');
(async () => {
  const s = await start(0), base = `http://127.0.0.1:${s.port}`;
  const call = async (m, p, b) => { const r = await fetch(base + '/api' + p, { method: m, headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json() }; };
  assert.equal((await call('POST', '/bots', { name: 'x', host: '127.0.0.1', username: 'PxBad', version: '1.21.4', proxy: 'ftp://nope' })).status, 400);
  await sleep(200);
  const url = `socks5://user:SECRETPW@127.0.0.1:${socks.address().port}`;
  const bot = (await call('POST', '/bots', { name: 'P', host: '127.0.0.1', port: 25565, username: 'PxBot', version: process.env.MC_VERSION || '1.21.4', proxy: url })).body;
  assert(!JSON.stringify(bot).includes('SECRETPW'), 'API leaks proxy password'); assert(/socks5:\/\/127\.0\.0\.1/.test(bot.proxy));
  await call('POST', `/bots/${bot.id}/start`);
  const ses = sessions.get(bot.id); let ok = false;
  for (let i = 0; i < 40 && !ok; i++) { await sleep(500); ok = ses.status.connected; }
  assert(ok, 'bot did not join via proxy'); assert(hits >= 1, 'proxy was not used');
  assert(!JSON.stringify(ses.snapshot()).includes('SECRETPW') && !ses.logs.some((l) => (l.msg || '').includes('SECRETPW')), 'password leaked in status/logs');
  console.log('[PASS] bot joined through the SOCKS5 proxy (proxy hits: ' + hits + '), password not exposed in API/status/logs');
  await call('POST', `/bots/${bot.id}/stop`); process.exit(0);
})().catch((e) => { console.log('[FAIL]', e.message); process.exit(1); });
