'use strict';
// Runs the Android entry (android-main.js) on Node 18: sql.js database, bots as worker_threads. Needs the local Paper on 127.0.0.1:25565.
const assert = require('assert'), { spawn } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'afka-')), TK = 'android-test-token-0123456789';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const api = async (m, p, b) => { const r = await fetch('http://127.0.0.1:3100/api' + p, { method: m, headers: { 'x-admin-token': TK, 'content-type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }); return r.json(); };
(async () => {
  assert(process.version.startsWith('v18.'), 'run this on Node 18, got ' + process.version);
  const p = spawn(process.execPath, [path.join(__dirname, '..', 'android-main.js'), dir, TK], { env: { ...process.env, PORT: '3100' }, stdio: 'inherit' });
  try {
    for (let i = 0; i < 40; i++) { try { if ((await fetch('http://127.0.0.1:3100/api/health')).ok) break; } catch {} await sleep(500); }
    for (let n = 1; n <= 3; n++) { const b = await api('POST', '/bots', { name: 'n18-' + n, host: '127.0.0.1', port: 25565, username: 'N18Test' + n, version: '1.21.4', auth: 'offline' }); assert(b.id, 'create failed ' + JSON.stringify(b)); await api('POST', `/bots/${b.id}/start`); }
    let ok = 0; for (let i = 0; i < 40 && ok < 3; i++) { await sleep(1500); ok = (await api('GET', '/bots')).filter((b) => b.status && b.status.connected).length; }
    assert.equal(ok, 3, 'bots connected: ' + ok);
    const bots = await api('GET', '/bots'); assert(bots.every((b) => String(b.pid).startsWith('thread-')), 'bots must run in worker threads');
    console.log('[PASS] Node 18 + sql.js + worker threads: 3 bots connected to the local Paper');
    await sleep(1500); // let the debounced sql.js save run
    assert(fs.statSync(path.join(dir, 'bots.db')).size > 0, 'database file not written'); console.log('[PASS] sql.js database persisted to disk');
  } finally { p.kill('SIGKILL'); }
  process.exit(0);
})().catch((e) => { console.log('[FAIL]', e.message); process.exit(1); });
