'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
process.env.AFK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'afksv-'));
const { start } = require('../src/manager/server'), { ADMIN_TOKEN } = require('../src/manager/crypto');
(async () => {
  const s = await start(0), base = `http://127.0.0.1:${s.port}`;
  const call = async (m, p, b) => { const r = await fetch(base + '/api' + p, { method: m, headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json() }; };
  const b = (await call('POST', '/bots', { name: 's', host: '127.0.0.1', username: 'Sv1', version: '1.21.4' })).body;
  assert.deepEqual((await call('PUT', `/bots/${b.id}/saved`, { messages: ['/sell all', 'hi', 'hi'] })).body, ['/sell all', 'hi']);
  assert.equal((await call('PUT', `/bots/${b.id}/saved`, { messages: ['a\nb'] })).status, 400);
  assert.deepEqual((await call('GET', `/bots/${b.id}/saved`)).body, ['/sell all', 'hi']);
  console.log('[PASS] saved messages: stored, de-duplicated, validated'); process.exit(0);
})().catch((e) => { console.log('[FAIL]', e.message); process.exit(1); });
