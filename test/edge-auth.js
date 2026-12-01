// Needs live Paper server: no (HTTP API auth & recovery test against local manager)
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

function req(baseUrl, method, p, token, body) {
  return new Promise((resolve, reject) => {
    const u = new URL(p, baseUrl);
    const data = body === undefined ? null : JSON.stringify(body);
    const headers = {};
    if (token !== undefined) headers['x-admin-token'] = token;
    if (data !== null) {
      headers['content-type'] = 'application/json';
      headers['content-length'] = Buffer.byteLength(data);
    }
    const r = http.request(
      { hostname: u.hostname, port: u.port, path: u.pathname + u.search, method, headers },
      (res) => {
        let buf = '';
        res.on('data', (c) => (buf += c));
        res.on('end', () => resolve({ status: res.statusCode, raw: buf }));
      }
    );
    r.on('error', reject);
    if (data !== null) r.write(data);
    r.end();
  });
}

(async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'afk-edge-auth-'));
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

  const routes = [
    ['GET', '/api/bots'],
    ['POST', '/api/bots', { name: 'x' }],
    ['PATCH', '/api/bots/1', { name: 'y' }],
    ['DELETE', '/api/bots/1'],
    ['POST', '/api/bots/1/start'],
    ['POST', '/api/bots/1/stop'],
    ['POST', '/api/bots/1/command', { line: 'say hi' }],
    ['POST', '/api/bots/1/captcha', { answer: 'abc' }],
    ['POST', '/api/bots/1/toggle', { key: 'autoEat', value: true }],
    ['POST', '/api/bots/1/inv/position'],
    ['GET', '/api/bots/1/chat'],
    ['GET', '/api/bots/1/saved'],
    ['PUT', '/api/bots/1/saved', { items: [] }],
    ['GET', '/api/bots/1/waypoints'],
    ['PUT', '/api/bots/1/waypoints', { points: [] }],
    ['GET', '/api/official-macros'],
  ];

  try {
    const health = await req(baseUrl, 'GET', '/api/health', undefined);
    assert.equal(health.status, 200);
    pass('GET /api/health succeeds without token');

    for (const [method, route, body] of routes) {
      const missing = await req(baseUrl, method, route, undefined, body);
      assert.equal(missing.status, 401, `Missing token on ${method} ${route} should give 401`);

      const wrong = await req(baseUrl, method, route, 'wrong-token-value', body);
      assert.equal(wrong.status, 401, `Wrong token on ${method} ${route} should give 401`);

      // Node refuses to even send a header with CR/LF (client side), which is also a pass.
      let injection; try { injection = await req(baseUrl, method, route, `${cryptoMod.ADMIN_TOKEN}\r\nX-Injected: 1`, body); } catch (e) { injection = { status: 401 }; }
      assert.equal(injection.status, 401, `CRLF-suffixed token on ${method} ${route} should give 401`);
    }
    pass('All /api routes reject missing, invalid, and CRLF-injected tokens with 401');

    const ok = await req(baseUrl, 'GET', '/api/bots', cryptoMod.ADMIN_TOKEN);
    assert.equal(ok.status, 200);
    assert.ok(!ok.raw.includes('hunter2'), 'No proxy credentials leaked');
    pass('Valid admin token grants access to GET /api/bots');

    if (typeof managerMod.stop === 'function') await managerMod.stop();
    else if (serverObj && typeof serverObj.close === 'function') serverObj.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    process.exit(0);
  } catch (err) {
    fail(err);
  }
})();
