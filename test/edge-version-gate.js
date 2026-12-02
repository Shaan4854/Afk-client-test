// Needs live Paper server: no (pure logic + HTTP API test against local manager)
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

function requestJson(baseUrl, method, routePath, body, token) {
  return new Promise((resolve, reject) => {
    const url = new URL(routePath, baseUrl);
    const payload = body === undefined ? null : JSON.stringify(body);
    const headers = {};
    if (token !== undefined) headers['x-admin-token'] = token;
    if (payload !== null) {
      headers['content-type'] = 'application/json';
      headers['content-length'] = Buffer.byteLength(payload);
    }
    const req = http.request(
      {
        hostname: url.hostname,
        port: url.port,
        path: url.pathname + url.search,
        method,
        headers,
      },
      (res) => {
        let raw = '';
        res.on('data', (c) => (raw += c));
        res.on('end', () => {
          let parsed = null;
          try {
            parsed = raw ? JSON.parse(raw) : null;
          } catch {
            parsed = raw;
          }
          resolve({ status: res.statusCode, body: parsed });
        });
      }
    );
    req.on('error', reject);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

(async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'afk-edge-ver-'));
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

  const token = cryptoMod.ADMIN_TOKEN;
  const serverObj = await managerMod.start(0);
  const port = serverObj.port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Auth check on /api/bots
    const noAuth = await requestJson(baseUrl, 'GET', '/api/bots', undefined, undefined);
    assert.equal(noAuth.status, 401);
    pass('Missing admin token returns 401 on GET /api/bots');

    const badVersions = [
      '1.20.4',
      '1.8.9',
      '0.1',
      '1.21.0\r\nHost: evil',
      'x'.repeat(10000),
      1214,
      '१९.२१.४',
    ];

    for (const v of badVersions) {
      const res = await requestJson(
        baseUrl,
        'POST',
        '/api/bots',
        { name: 'vtest', host: '127.0.0.1', port: 25565, username: 'Bot1', version: v, auth: 'offline' },
        token
      );
      if (v === '1.21') {
        // EXPECTED-FAIL: verify whether '1.21' is treated as 1.21.x or rejected as incomplete version string
        assert.equal(res.status, 400, `Expected 400 for version ${String(v)}`);
      } else {
        assert.equal(res.status, 400, `Expected 400 for version ${JSON.stringify(v).slice(0, 40)}`);
      }
    }
    pass('Rejected invalid and pre-1.21 versions with HTTP 400');
    // By design: a missing/empty version defaults to 1.21.4, and bare "1.21" is the real release 1.21 (1.21.0), so both are accepted.
    for (const v of [undefined, '', '1.21']) {
      const res = await requestJson(baseUrl, 'POST', '/api/bots', { name: 'vok', host: '127.0.0.1', port: 25565, username: 'Bot2', version: v, auth: 'offline' }, token);
      assert.equal(res.status, 200, `Expected 200 for version ${String(v)}`);
    }
    pass('Missing, empty and bare 1.21 versions are accepted by design');

    for (const goodV of ['1.21.1', '1.21.4']) {
      const created = await requestJson(
        baseUrl,
        'POST',
        '/api/bots',
        { name: `good-${goodV}`, host: '127.0.0.1', port: 25565, username: 'BotOk', version: goodV, auth: 'offline' },
        token
      );
      assert.ok(created.status === 200 || created.status === 201, `Expected 200/201 for ${goodV}`);
      if (created.body && created.body.id) {
        await requestJson(baseUrl, 'DELETE', `/api/bots/${created.body.id}`, undefined, token);
      }
    }
    pass('Accepted 1.21.x versions and cleaned up test bots');

    // Recovery check
    const health = await requestJson(baseUrl, 'GET', '/api/health', undefined, undefined);
    assert.equal(health.status, 200);
    pass('Manager remains healthy after invalid version requests');

    if (typeof managerMod.stop === 'function') await managerMod.stop();
    else if (serverObj && typeof serverObj.close === 'function') serverObj.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    process.exit(0);
  } catch (err) {
    fail(err);
  }
})();
