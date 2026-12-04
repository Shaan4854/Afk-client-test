'use strict';
// Packet order and timing of what the client sends in the configuration phase, checked on a local mock server (1.21.4, offline).
// The 1.21 vanilla client sends the brand ("vanilla") first and the client information (settings) right after it, back to back, once. A strict proxy plugin may kick on missing, late or reordered brand/settings.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), mc = require('minecraft-protocol');
process.env.AFK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'afkco-'));
const sessions = require('../src/manager/sessions'), { start } = require('../src/manager/server'), { ADMIN_TOKEN } = require('../src/manager/crypto');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const s = await start(0), base = `http://127.0.0.1:${s.port}`;
  const call = async (m, p, b) => { const r = await fetch(base + '/api' + p, { method: m, headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN }, body: b ? JSON.stringify(b) : undefined }); let j = null; try { j = await r.json(); } catch {} return { status: r.status, body: j }; };
  const srv = mc.createServer({ 'online-mode': false, version: '1.21.4', port: 0, host: '127.0.0.1', maxPlayers: 5 });
  await new Promise((r) => srv.on('listening', r)); const port = srv.socketServer.address().port;
  const rec = [], playSettings = []; let t0 = 0;
  srv.on('playerJoin', (c) => { try { c.write('login', { entityId: c.id, isHardcore: false, worldNames: ['minecraft:overworld'], maxPlayers: 5, viewDistance: 10, simulationDistance: 10, reducedDebugInfo: false, enableRespawnScreen: true, doLimitedCrafting: false, worldState: { dimension: 0, name: 'minecraft:overworld', hashedSeed: 0, gamemode: 0, previousGamemode: 255, isDebug: false, isFlat: false, death: undefined, portalCooldown: 0, seaLevel: 63 }, enforcesSecureChat: false }); } catch (e) { console.log('login write failed', e.message); } c.on('packet', (d, m) => { if (m.state === 'play' && m.name === 'settings') playSettings.push(Date.now()); }); });
  srv.on('connection', (c) => { c.on('packet', (d, m) => { if (m.state === 'configuration') { if (!t0) t0 = Date.now(); rec.push({ settings: m.name === 'settings' ? d : undefined, name: m.name, ch: d && d.channel, val: d && d.data && d.data.toString ? String(d.data).slice(0, 20) : undefined, t: Date.now() - t0 }); } }); setTimeout(() => { try { c.end('done'); } catch {} }, 4500); });
  const b = (await call('POST', '/bots', { name: 'co', host: '127.0.0.1', port, version: '1.21.4', username: 'OrderBot' })).body; await call('POST', `/bots/${b.id}/start`);
  const d = Date.now() + 15000; while (Date.now() < d && !rec.some((r) => r.name === 'finish_configuration' || r.name === 'custom_payload') ) await sleep(200);
  await sleep(3000); sessions.get(b.id).stop();
  console.log(JSON.stringify(rec));
  const iB = rec.findIndex((r) => r.name === 'custom_payload' && /brand/.test(r.ch || '')), iS = rec.findIndex((r) => r.name === 'settings');
  assert(iB >= 0 && iS >= 0, 'brand and settings must both be sent in configuration: ' + JSON.stringify(rec));
  assert(iB < iS, `brand must come before settings (brand #${iB}, settings #${iS})`);
  assert(rec[iS].t - rec[iB].t < 100, `settings must follow the brand immediately, gap ${rec[iS].t - rec[iB].t} ms`);
  assert(rec[iB].t < 400, 'brand must be sent right after login_acknowledged, was at ' + rec[iB].t + ' ms');
  assert.equal(rec.filter((r) => r.name === 'custom_payload' && /brand/.test(r.ch || '')).length, 1, 'brand must be sent once');
  const st = rec[iS].settings; assert(st, 'settings packet content not recorded');
  assert.equal(st.locale, 'en_us', 'vanilla sends the language code lower case (en_us), got ' + st.locale);
  assert.deepEqual([st.viewDistance, st.chatFlags, st.chatColors, st.skinParts, st.mainHand, st.enableTextFiltering, st.enableServerListing, st.particleStatus], [12, 0, true, 127, 1, false, true, 'all'], 'client information must equal the vanilla defaults: ' + JSON.stringify(st));
  assert.equal(rec.filter((r) => r.name === 'settings').length, 1, 'settings must be sent once');
  assert.equal(playSettings.length, 0, 'vanilla sends no second client information in play right after login (mineflayer does; a duplicate is a bad-packets heuristic)');
  console.log('[PASS] configuration phase: brand first, settings right after, both once and immediately'); process.exit(0);
})().catch((e) => { console.log('[FAIL]', e.stack.split('\n').slice(0, 3).join(' | ')); process.exit(1); });
