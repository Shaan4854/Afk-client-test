'use strict';
// Regression for the "blank kick on rejoin after verification" class: servers store a cookie when a client passes verification, then kick a rejoin that cannot present it.
// Local mock servers (1.21.4, offline). Without cookie support the bot gets a blank disconnect on the rejoin; with it the rejoin stays connected.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), mc = require('minecraft-protocol');
process.env.AFK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'afkck-'));
const sessions = require('../src/manager/sessions'), { start } = require('../src/manager/server'), { ADMIN_TOKEN } = require('../src/manager/crypto');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms) => { const t = Date.now(); for (;;) { try { const v = await fn(); if (v) return v; } catch {} if (Date.now() - t > ms) return false; await sleep(300); } };
const KEY = 'mock:verified';
const spawn = (c) => { /* no world needed: acceptance + staying connected is what matters */ }; const _unused = (c) => c.write('position', { teleportId: 1, x: 0, y: 100, z: 0, dx: 0, dy: 0, dz: 0, yaw: 0, pitch: 0, flags: { onGround: false, x: false, y: false, z: false, yaw: false, pitch: false, dx: false, dy: false, dz: false, yawDelta: false } });
const mk = () => mc.createServer({ 'online-mode': false, version: '1.21.4', port: 0, host: '127.0.0.1', maxPlayers: 5 });
const portOf = async (srv) => { await new Promise((r) => srv.on('listening', r)); return srv.socketServer.address().port; };
// Asks for the cookie in play state; keeps the player only if it matches, else blank-kicks after 3 s.
const requireCookie = (c, stats) => { stats.asked++; let done = false; c.once('cookie_response', (p) => { done = true; if (p.value && Buffer.from(p.value).toString() === 'ok-' + c.username) { stats.accepted++; } else { stats.refused++; c.end(' '); } }); c.write('cookie_request', { cookie: KEY }); setTimeout(() => { if (!done) { stats.refused++; stats.silent++; try { c.end(' '); } catch {} } }, 3000); };
(async () => {
  const s = await start(0), base = `http://127.0.0.1:${s.port}`;
  const call = async (m, p, b) => { const r = await fetch(base + '/api' + p, { method: m, headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN }, body: b ? JSON.stringify(b) : undefined }); let j = null; try { j = await r.json(); } catch {} return { status: r.status, body: j }; };
  // Part 1: first join stores the cookie and is kicked (like "verified, join again"); the rejoin must present the cookie.
  const A = mk(), pa = await portOf(A), stA = { joins: 0, asked: 0, accepted: 0, refused: 0, silent: 0 }; const seen = new Set();
  A.on('playerJoin', (c) => { stA.joins++; if (!seen.has(c.username)) { seen.add(c.username); c.write('store_cookie', { key: KEY, value: Buffer.from('ok-' + c.username) }); setTimeout(() => c.end(' '), 400); } else { spawn(c); requireCookie(c, stA); } });
  const b1 = (await call('POST', '/bots', { name: 'ck', host: '127.0.0.1', port: pa, version: '1.21.4', username: 'CookieBot' })).body; await call('POST', `/bots/${b1.id}/start`); const ses = sessions.get(b1.id);
  assert(await until(() => stA.joins >= 2, 40000), 'bot never rejoined; joins=' + stA.joins);
  assert(await until(() => stA.accepted >= 1, 8000), `rejoin was not accepted: ${JSON.stringify(stA)} logs=${JSON.stringify(ses.logs.slice(-6).map((l) => l.msg.slice(0, 100)))}`);
  await sleep(7000); const after = ses.logs.map((l) => l.msg); const idx = after.map((m) => /Server asked for/.test(m)).lastIndexOf(true); assert(!after.slice(idx).some((m) => /Kicked:|Disconnected:/.test(m)), 'kicked or disconnected after presenting the cookie: ' + JSON.stringify(after.slice(idx).map((m) => m.slice(0, 120)))); assert.equal(stA.refused, 0, JSON.stringify(stA));
  console.log(`[PASS] cookie stored on the first join, presented on the rejoin: accepted and still connected (${JSON.stringify(stA)})`);
  // Part 1b: full Stop/Start (new engine process, empty memory): the cookie comes from the private file on disk.
  const CK = require('../src/cookies'); assert(fs.existsSync(CK.file(b1.id)), 'cookie file not written'); assert.equal((fs.statSync(CK.file(b1.id)).mode & 0o077), 0, 'cookie file must be private (0600)');
  ses.stop(); await sleep(3500); const acc0 = stA.accepted; await call('POST', `/bots/${b1.id}/start`);
  assert(await until(() => stA.accepted > acc0, 30000), 'after Stop/Start the saved cookie was not presented: ' + JSON.stringify(stA));
  console.log('[PASS] cookie survives a full Stop/Start of the bot (read back from its private file)');
  ses.stop(); await sleep(1500);
  const del = await call('DELETE', `/bots/${b1.id}`); assert(del.status < 300, 'delete failed'); assert(!fs.existsSync(CK.file(b1.id)), 'cookie file must be removed with the bot'); console.log('[PASS] removing the bot deletes its cookie file');
  // Part 2: transfer packet to another host:port, cookie travels with the bot.
  const B = mk(), pb = await portOf(B), stB = { joins: 0, asked: 0, accepted: 0, refused: 0, silent: 0 };
  B.on('playerJoin', (c) => { stB.joins++; spawn(c); requireCookie(c, stB); });
  const C = mk(), pc = await portOf(C); C.on('playerJoin', (c) => { c.write('store_cookie', { key: KEY, value: Buffer.from('ok-' + c.username) }); setTimeout(() => c.write('transfer', { host: '127.0.0.1', port: pb }), 300); });
  const b2 = (await call('POST', '/bots', { name: 'tr', host: '127.0.0.1', port: pc, version: '1.21.4', username: 'TransferBot' })).body; await call('POST', `/bots/${b2.id}/start`); const ses2 = sessions.get(b2.id);
  assert(await until(() => stB.accepted >= 1, 30000), `transfer target did not get the bot with its cookie: ${JSON.stringify(stB)} logs=${JSON.stringify(ses2.logs.slice(-6).map((l) => l.msg.slice(0, 100)))}`);
  await sleep(5000); const a2 = ses2.logs.map((m) => m.msg); assert(!a2.slice(a2.findIndex((m) => /Transfer\] Connecting/.test(m))).some((m) => /Kicked:|Disconnected:/.test(m)), 'kicked after the transfer: ' + JSON.stringify(a2.slice(-5).map((m) => m.slice(0, 120)))); assert.equal(stB.refused, 0, JSON.stringify(stB)); assert(a2.some((m) => /Transfer\] Connecting/.test(m)), 'no transfer log');
  console.log(`[PASS] transfer packet followed to the new host:port with the cookie (${JSON.stringify(stB)})`);
  ses2.stop(); await sleep(500); process.exit(0);
})().catch((e) => { console.log('[FAIL]', e.stack.split('\n').slice(0, 3).join(' | ')); process.exit(1); });
