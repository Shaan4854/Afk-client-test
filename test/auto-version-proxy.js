'use strict';
// A proxy (Velocity/Bungee) echoes the version we ping with, so "auto" picks the newest; the older backend then kicks "Outdated server! I'm still on 1.21.4".
// The bot must rejoin once with exactly that version. Mock server (1.21.4) whose ping echoes the client's protocol, like the proxies do.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), mc = require('minecraft-protocol');
process.env.AFK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'afkav-'));
const sessions = require('../src/manager/sessions'), { start } = require('../src/manager/server'), { ADMIN_TOKEN } = require('../src/manager/crypto');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const s = await start(0), base = `http://127.0.0.1:${s.port}`;
  const call = async (m, p, b) => { const r = await fetch(base + '/api' + p, { method: m, headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN }, body: b ? JSON.stringify(b) : undefined }); let j = null; try { j = await r.json(); } catch {} return { status: r.status, body: j }; };
  let joins = 0, kicksOutdated = 0;
  const srv = mc.createServer({ 'online-mode': false, version: '1.21.4', port: 0, host: '127.0.0.1', maxPlayers: 5, beforeLogin: (c) => { if (c.protocolVersion !== 769) c.end("Outdated server! I'm still on 1.21.4"); }, beforePing: (resp, client) => { resp.version = { name: 'Proxy 1.8-1.21.x', protocol: client.protocolVersion }; return resp; } });
  srv.on('playerJoin', (c) => { if (c.protocolVersion !== 769) return; joins++; setTimeout(() => { try { c.end('bye'); } catch {} }, 20000); });
  await new Promise((r) => srv.on('listening', r)); const port = srv.socketServer.address().port;
  const b = (await call('POST', '/bots', { name: 'av', host: '127.0.0.1', port, version: 'auto', username: 'AutoVerBot' })).body; await call('POST', `/bots/${b.id}/start`);
  const ses = sessions.get(b.id); const t0 = Date.now();
  while (Date.now() - t0 < 40000 && joins < 1) await sleep(300);
  const logs = ses.logs.map((l) => l.msg || '');
  console.log(logs.filter((l) => /Version|Outdated|Kicked|Spawned/.test(l)).map((l) => '   ' + l.slice(0, 160)).join('\n'));
  assert(joins >= 1, 'bot never got in; it kept using the proxy-echoed version');
  assert(logs.some((l) => /Outdated server/.test(l)) && logs.some((l) => /Rejoining with that version/.test(l)), 'expected one Outdated-server kick, then a rejoin with the backend version');
  assert(logs.filter((l) => /Kicked:/.test(l)).length <= 2, 'looped on kicks');
  console.log('[PASS] auto version behind a proxy: "Outdated server, I am still on 1.21.4" -> rejoined with 1.21.4 and got in'); ses.stop(); await sleep(3500); const k0 = logs.filter((l) => /Outdated server/.test(l)).length; await call('POST', `/bots/${b.id}/start`);
  const t1 = Date.now(); while (Date.now() - t1 < 30000 && joins < 2) await sleep(300);
  assert(joins >= 2, 'after Stop/Start the bot did not get in again'); assert.equal(ses.logs.map((l) => l.msg || '').filter((l) => /Outdated server/.test(l)).length, k0, 'after Stop/Start it tried the wrong version again');
  console.log('[PASS] Stop/Start remembers the version the server asked for (no second wrong-version kick)'); ses.stop(); process.exit(0);
})().catch((e) => { console.log('[FAIL]', e.stack.split('\n').slice(0, 3).join(' | ')); process.exit(1); });
