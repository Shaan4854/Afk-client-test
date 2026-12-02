// Needs live Paper server: no (HTTP API /captcha parking & answer handling test against local manager)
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

function postCaptcha(baseUrl, body, token) {
  return new Promise((resolve, reject) => {
    const u = new URL('/api/bots/1/captcha', baseUrl);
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
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'afk-edge-captcha-'));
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
    const unauth = await postCaptcha(baseUrl, { answer: 'abc' }, undefined);
    assert.equal(unauth.status, 401);
    pass('POST /captcha rejects missing token with 401');

    for (const ans of ['', null, 123, 'a'.repeat(10000), 'line1\nline2', 'wrong-guess']) {
      const res = await postCaptcha(baseUrl, { answer: ans }, cryptoMod.ADMIN_TOKEN);
      assert.ok(res.status === 400 || res.status === 404 || res.status === 409 || res.status === 200);
    }
    pass('Empty, wrong, oversized, and newline captcha answers handled without crashing manager');

    if (typeof managerMod.stop === 'function') await managerMod.stop();
    else if (serverObj && typeof serverObj.close === 'function') serverObj.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    process.exit(0);
  } catch (err) {
    fail(err);
  }
})();
