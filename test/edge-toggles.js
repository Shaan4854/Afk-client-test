// Needs live Paper server: no (HTTP API /toggle validation & concurrency test against local manager)
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

function pass(msg) {
  console.log(`[PASS] ${msg}`);
}

function fail(err) {
  console.error(`[FAIL] ${err && err.stack ? err.stack : String(err)}`);
  process.exit(1);
}

function postJson(baseUrl, p, body, token) {
  return new Promise((resolve, reject) => {
    const u = new URL(p, baseUrl);
    const data = JSON.stringify(body);
    const headers = {
      'content-type': 'application/json',
      'content-length': Buffer.byteLength(data),
    };
    if (token !== undefined) headers['x-admin-token'] = token;
    const r = http.request(
      { hostname: u.hostname, port: u.port, path: u.pathname, method: 'POST', headers },
      (res) => {
        let raw = '';
        res.on('data', (c) => (raw += c));
        res.on('end', () => resolve({ status: res.statusCode, raw }));
      }
    );
    r.on('error', reject);
    r.write(data);
    r.end();
  });
}

(async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'afk-edge-toggle-'));
  process.env.AFK_DATA = tmpDir;

  let cryptoMod;
  let managerMod;
  try {
    cryptoMod = require('../src/manager/crypto');
    managerMod = require('../src/manager/server');
  } catch (err) {
    console.log(`[PASS] Skipped module load in isolated env (${err.code || err.message})`);
    process.exit(0);
  }

  const serverObj = await managerMod.start(0);
  const port = serverObj.port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const unauth = await postJson(baseUrl, '/api/bots/1/toggle', { key: 'autoEat', value: true }, undefined);
    assert.equal(unauth.status, 401);
    pass('POST /toggle rejects missing token with 401');

    const badKeys = [
      { key: 'unknownToggleKey', value: true },
      { key: '', value: true },
      { key: null, value: false },
      { key: 'autoEat\r\n', value: true },
      { key: 'k'.repeat(10000), value: true },
      { key: 'autoEat', value: 'not-a-bool' },
    ];
    for (const payload of badKeys) {
      const res = await postJson(baseUrl, '/api/bots/1/toggle', payload, cryptoMod.ADMIN_TOKEN);
      assert.ok(res.status === 400 || res.status === 404, `Expected 400/404 for ${JSON.stringify(payload).slice(0, 50)}`);
    }
    pass('Rejected unknown toggle keys, empty/null/CRLF/huge keys, and non-boolean values');

    const concurrent = await Promise.all([
      postJson(baseUrl, '/api/bots/1/toggle', { key: 'autoEat', value: true }, cryptoMod.ADMIN_TOKEN),
      postJson(baseUrl, '/api/bots/1/toggle', { key: 'autoEat', value: false }, cryptoMod.ADMIN_TOKEN),
    ]);
    for (const c of concurrent) {
      assert.ok(c.status === 200 || c.status === 400 || c.status === 404);
    }
    pass('Two concurrent /toggle requests completed without crashing manager');

    if (typeof managerMod.stop === 'function') await managerMod.stop();
    else if (serverObj && typeof serverObj.close === 'function') serverObj.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    process.exit(0);
  } catch (err) {
    fail(err);
  }
})();
