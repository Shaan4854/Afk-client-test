'use strict';
// Vanilla resource locations default a missing namespace to minecraft:. A server that STORES "verified" but later ASKS for
// "minecraft:verified" (or the reverse) must still get the cookie back - otherwise the verified rejoin looks cookie-less and is blank-kicked.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), mc = require('minecraft-protocol');
process.env.AFK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'afkcn-'));
const sessions = require('../src/manager/sessions'), { start } = require('../src/manager/server'), { ADMIN_TOKEN } = require('../src/manager/crypto');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms) => { const t = Date.now(); for (;;) { try { const v = await fn(); if (v) return v; } catch {} if (Date.now() - t > ms) return false; await sleep(300); } };
const mk = () => mc.createServer({ 'online-mode': false, version: '1.21.4', port: 0, host: '127.0.0.1', maxPlayers: 5 });
const portOf = async (srv) => { await new Promise((r) => srv.on('listening', r)); return srv.socketServer.address().port; };
(async () => {
  const s = await start(0), base = `http://127.0.0.1:${s.port}`;
  const call = async (m, p, b) => { const r = await fetch(base + '/api' + p, { method: m, headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN }, body: b ? JSON.stringify(b) : undefined }); let j = null; try { j = await r.json(); } catch {} return { status: r.status, body: j }; };
  const A = mk(), pa = await portOf(A), st = { joins: 0, accepted: 0, refused: 0 }; const seen = new Set();
  // First join: store the cookie WITHOUT a namespace, then kick ("verified, join again"). Rejoin: ask for it WITH the minecraft: namespace.
  A.on('playerJoin', (c) => {
    st.joins++;
    if (!seen.has(c.username)) { seen.add(c.username); c.write('store_cookie', { key: 'verified', value: Buffer.from('ok-' + c.username) }); setTimeout(() => c.end(' '), 400); }
    else {
      let done = false;
      c.once('cookie_response', (p) => { done = true; if (p.value && Buffer.from(p.value).toString() === 'ok-' + c.username) st.accepted++; else { st.refused++; c.end(' '); } });
      c.write('cookie_request', { cookie: 'minecraft:verified' });
      setTimeout(() => { if (!done) { st.refused++; try { c.end(' '); } catch {} } }, 3000);
    }
  });
  const b = (await call('POST', '/bots', { name: 'cn', host: '127.0.0.1', port: pa, version: '1.21.4', username: 'CookieNsBot' })).body; await call('POST', `/bots/${b.id}/start`); const ses = sessions.get(b.id);
  assert(await until(() => st.joins >= 2, 40000), 'bot never rejoined; joins=' + st.joins);
  assert(await until(() => st.accepted >= 1, 8000), `namespace-mismatched cookie was not presented: ${JSON.stringify(st)} logs=${JSON.stringify(ses.logs.slice(-6).map((l) => l.msg.slice(0, 100)))}`);
  assert.equal(st.refused, 0, JSON.stringify(st));
  console.log('[PASS] cookie stored as "verified", requested as "minecraft:verified": normalized and presented, rejoin accepted');
  ses.stop(); await sleep(300); process.exit(0);
})().catch((e) => { console.log('[FAIL]', e.message); process.exit(1); });
