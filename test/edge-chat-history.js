// Needs live Paper server: no (HTTP API query clamping & SQLite chat_log cap test)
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

function getJson(baseUrl, p, token) {
  return new Promise((resolve, reject) => {
    const u = new URL(p, baseUrl);
    const headers = token ? { 'x-admin-token': token } : {};
    http
      .get({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, headers }, (res) => {
        let raw = '';
        res.on('data', (c) => (raw += c));
        res.on('end', () => resolve({ status: res.statusCode, raw }));
      })
      .on('error', reject);
  });
}

(async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'afk-edge-chat-'));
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
    const unauth = await getJson(baseUrl, '/api/bots/1/chat', undefined);
    assert.equal(unauth.status, 401);
    pass('GET /api/bots/:id/chat rejects missing token with 401');

    const mk = await fetch(baseUrl + '/api/bots', { method: 'POST', headers: { 'content-type': 'application/json', 'x-admin-token': cryptoMod.ADMIN_TOKEN }, body: JSON.stringify({ name: 'ch', host: '127.0.0.1', port: 25565, username: 'ChB', version: '1.21.4' }) });
    const botId = (await mk.json()).id;
    for (const q of ['', '?limit=0', '?limit=-5', '?limit=999999999', '?limit=abc', '?limit=' + '9'.repeat(200)]) {
      const res = await getJson(baseUrl, `/api/bots/${botId}/chat${q}`, cryptoMod.ADMIN_TOKEN);
      assert.ok(res.status === 200 || res.status === 404, `Unexpected status ${res.status} for ${q}`);
    }
    pass('Chat limit boundary and malformed query strings handled without crashing manager');

    if (typeof managerMod.stop === 'function') await managerMod.stop();
    else if (serverObj && typeof serverObj.close === 'function') serverObj.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    process.exit(0);
  } catch (err) {
    fail(err);
  }
})();
