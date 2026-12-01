'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
process.env.AFK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'afkg-'));
const { start } = require('../src/manager/server'), { ADMIN_TOKEN } = require('../src/manager/crypto');
(async () => {
  const s = await start(0), base = `http://127.0.0.1:${s.port}`;
  const call = async (m, p, b) => { const r = await fetch(base + '/api' + p, { method: m, headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json() }; };
  const b = (await call('POST', '/bots', { name: 'g', host: '127.0.0.1', username: 'G1', version: '1.21.4', guiJoin: [{ name: 'compass' }, { slot: 13 }] })).body;
  assert.deepEqual(b.guiJoin, [{ name: 'compass' }, { slot: 13 }]);
  assert.equal((await call('PATCH', '/bots/' + b.id, { guiJoin: [{ foo: 1 }] })).status, 400);
  assert.deepEqual((await call('PATCH', '/bots/' + b.id, { guiJoin: [] })).body.guiJoin, []);
  console.log('[PASS] guiJoin saved, validated and cleared through the API'); process.exit(0);
})().catch((e) => { console.log('[FAIL]', e.message); process.exit(1); });
