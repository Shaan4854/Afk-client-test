'use strict';
// Needs plain offline Paper on 127.0.0.1:25565 with console fifo at MC_FIFO (default /tmp/mc/in.fifo).
// Checks: Discord webhook alerts (local receiver), stop-on-hit (logs out, no reconnect), stop-on-player.
process.env.AFK_ALLOW_LOCAL_WEBHOOK = '1'; process.env.AFK_WEBHOOK_GAP_MS = '1';
const assert = require('assert'), http = require('http'), fs = require('fs'), os = require('os'), path = require('path');
process.env.AFK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'afks-'));
const sessions = require('../src/manager/sessions'), { start } = require('../src/manager/server'), { ADMIN_TOKEN } = require('../src/manager/crypto');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const got = []; const rx = http.createServer((q, r) => { let b = ''; q.on('data', (d) => b += d); q.on('end', () => { got.push(JSON.parse(b)); r.end('{}'); }); }).listen(0, '127.0.0.1');
const FIFO = process.env.MC_FIFO || '/tmp/mc/in.fifo'; const con = (c) => fs.writeFileSync(FIFO, c + '\n', { flag: 'a' });
const wait = async (f, n = 40) => { for (let i = 0; i < n; i++) { if (f()) return true; await sleep(500); } return false; };
(async () => {
  const s = await start(0), base = `http://127.0.0.1:${s.port}`;
  const call = async (m, p, b) => { const r = await fetch(base + '/api' + p, { method: m, headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json() }; };
  assert.equal((await call('POST', '/bots', { name: 'x', host: '127.0.0.1', username: 'HookBad', version: '1.21.4', webhook: 'https://evil.example/hook' })).status, 400);
  const url = `http://127.0.0.1:${rx.address().port}/hook-SECRETTOKEN`;
  const bot = (await call('POST', '/bots', { name: 'Stopper', host: '127.0.0.1', port: 25565, username: 'StopHit', version: process.env.MC_VERSION || '1.21.4', webhook: url, stop: { onHit: true } })).body;
  assert(!JSON.stringify(bot).includes('SECRETTOKEN') && bot.webhook === true && bot.stop.onHit === true);
  console.log('[PASS] bad webhook host rejected, webhook URL not exposed by API');
  await call('POST', `/bots/${bot.id}/start`);
  const ses = sessions.get(bot.id);
  assert(await wait(() => ses.status.connected), 'did not join'); await sleep(2500);
  assert(await wait(() => got.some((g) => /Joined the server/.test(g.content)), 10), 'no joined webhook');
  console.log('[PASS] joined alert reached the webhook');
  con('gamemode survival StopHit'); await sleep(1500); con('damage StopHit 2');
  assert(await wait(() => ses.logs.some((l) => /\[Stop\] took damage/.test(l.msg)), 20), 'no stop on hit');
  assert(await wait(() => got.some((g) => /Stop condition/.test(g.content)), 10), 'no stopped webhook');
  await sleep(14000);
  const after = ses.logs.map((l) => l.msg); const i0 = after.findIndex((m) => /\[Stop\] took damage/.test(m));
  assert.equal(after.slice(i0).filter((m) => /Connecting to/.test(m)).length, 0, 'reconnected after stop');
  assert.equal(ses.status.needsHuman, 'stopped');
  assert(!got.some((g) => JSON.stringify(g).includes('SECRETTOKEN')));
  console.log('[PASS] stop-on-hit: logged out, alert sent, no reconnect');
  await call('POST', `/bots/${bot.id}/stop`);
  // stop on player
  const b2 = (await call('POST', '/bots', { name: 'Watcher', host: '127.0.0.1', port: 25565, username: 'StopPly', version: process.env.MC_VERSION || '1.21.4', stop: { onPlayer: true } })).body;
  await call('POST', `/bots/${b2.id}/start`); const s2 = sessions.get(b2.id);
  assert(await wait(() => s2.status.connected), 'watcher did not join'); await sleep(2000);
  const b3 = (await call('POST', '/bots', { name: 'Visitor', host: '127.0.0.1', port: 25565, username: 'Visitor1', version: process.env.MC_VERSION || '1.21.4' })).body;
  await call('POST', `/bots/${b3.id}/start`);
  assert(await wait(() => s2.logs.some((l) => /\[Stop\] player Visitor1/.test(l.msg)), 30), 'no stop on player');
  console.log('[PASS] stop-on-player: watcher logged out when another player appeared');
  await call('POST', `/bots/${b3.id}/stop`); await call('POST', `/bots/${b2.id}/stop`); process.exit(0);
})().catch((e) => { console.log('[FAIL]', e.message); process.exit(1); });
