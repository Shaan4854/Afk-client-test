'use strict';
// SRV lookup + kick-reason text. No Minecraft server needed. The live lookup uses public DNS only (no game server is contacted).
const assert = require('assert');
const { parseDoh, resolveMcSrv } = require('../src/srv');
const { extractText } = require('../src/util');
(async () => {
  const r = parseDoh({ Answer: [{ type: 33, data: '1 1 19138 podar.bananamc.fun.' }, { type: 1, data: '1.2.3.4' }, { type: 33, data: '0 5 19105 play.bananamc.fun.' }] });
  assert.deepEqual(r.map((x) => x.port), [19138, 19105]); assert.equal(r[0].name, 'podar.bananamc.fun');
  console.log('[PASS] DoH SRV answer parsed (host and port, trailing dot removed)');
  const live = await resolveMcSrv('play.bananamc.fun');
  assert(live.length && live.every((x) => x.port > 1024 && x.port !== 25565), 'live SRV lookup for play.bananamc.fun failed: ' + JSON.stringify(live));
  console.log('[PASS] live lookup: _minecraft._tcp.play.bananamc.fun -> ' + live[0].name + ':' + live[0].port);
  assert.deepEqual(await resolveMcSrv('example.invalid'), []);
  console.log('[PASS] host with no SRV record returns none (falls back to port 25565)');
  assert.equal(extractText({ translate: 'multiplayer.disconnect.not_whitelisted' }), 'multiplayer.disconnect.not_whitelisted');
  assert.equal(extractText({ type: 'compound', value: { translate: { type: 'string', value: 'disconnect.spam' }, with: { type: 'list', value: [] } } }).trim(), 'disconnect.spam');
  console.log('[PASS] kick reason with a translate component is shown instead of an empty line');
  // The connect hook used for SRV targets: the client must dial the SRV host:port (not 25565) and send ONE handshake that names the original host.
  const net = require('net'), mineflayer = require('mineflayer'), { connectVia } = require('../src/srv');
  const got = []; const srv = net.createServer((s) => { s.once('data', (d) => { got.push(d); s.destroy(); }); }); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const bot = mineflayer.createBot({ host: 'play.example.test', port: 25565, username: 'SrvT', version: '1.21.4', auth: 'offline', connect: connectVia('127.0.0.1', srv.address().port) });
  bot.on('error', () => {}); await new Promise((r) => setTimeout(r, 1500)); bot.end();
  assert(got.length === 1, 'server did not get exactly one connection/handshake: ' + got.length);
  assert(got[0].includes(Buffer.from('play.example.test')), 'handshake does not name the original host');
  console.log('[PASS] connect hook: dials the SRV target, one handshake, original hostname kept in the handshake');
  srv.close();
  process.exit(0);
})().catch((e) => { console.log('[FAIL]', e.message); process.exit(1); });
