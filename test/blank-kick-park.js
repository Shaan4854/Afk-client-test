'use strict';
// A local mock server that always disconnects the client with a blank reason before the world: after AFK_MAX_BLANK_KICKS the bot must stop retrying and say "refuses this network" (needsHuman 'refused').
process.env.AFK_MAX_BLANK_KICKS = '2';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), mc = require('minecraft-protocol');
process.env.AFK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'afkblank-'));
const { start } = require('../src/manager/server'), { ADMIN_TOKEN } = require('../src/manager/crypto');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  let joins = 0;
  const srv = mc.createServer({ 'online-mode': false, version: '1.21.4', port: 0, host: '127.0.0.1', maxPlayers: 5 });
  await new Promise((r) => srv.on('listening', r)); const mport = srv.socketServer.address().port;
  srv.on('playerJoin', (c) => { joins++; setTimeout(() => c.end(' '), 300); });
  const s = await start(0), base = `http://127.0.0.1:${s.port}`;
  const call = async (m, p, b) => { const r = await fetch(base + '/api' + p, { method: m, headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN }, body: b ? JSON.stringify(b) : undefined }); let j = null; try { j = await r.json(); } catch {} return { status: r.status, body: j }; };
  const c = await call('POST', '/bots', { name: 'blank', host: '127.0.0.1', port: mport, version: '1.21.4', username: 'BlankBot' }); assert(c.status < 300, JSON.stringify(c));
  const id = c.body.id; assert((await call('POST', `/bots/${id}/start`)).status < 300);
  let st; for (let i = 0; i < 90; i++) { await sleep(1000); const l = (await call('GET', '/bots')).body; st = (l.find((b) => b.id === id) || {}).status || {}; if (st.needsHuman === 'refused') break; }
  assert.equal(st.needsHuman, 'refused', 'bot should park as refused, got ' + JSON.stringify(st));
  const n = joins; await sleep(12000); assert.equal(joins, n, 'must not retry after parking'); 
  console.log(`[PASS] ${n} blank kicks then parked as "refused", no further retries`);
  process.exit(0);
})().catch((e) => { console.log('[FAIL]', e.stack.split('\n').slice(0, 3).join(' | ')); process.exit(1); });
