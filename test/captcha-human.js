'use strict';
// Needs the local test Paper (with AfkTestKit, see testplugin/) on 127.0.0.1:25565 and its log at MC_LOG (default /tmp/mc/log.txt).
// Human-types flow end to end on OUR OWN server: a bot named Cap* gets a map captcha (4 digits). The app must show it, a "human" types the answer
// (the test reads the code from the server log, like a person reads the map), then the bot must carry on: spawned, chat received, position, inventory.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
process.env.AFK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'afkch-'));
const sessions = require('../src/manager/sessions'), { start } = require('../src/manager/server'), { ADMIN_TOKEN } = require('../src/manager/crypto');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LOG = process.env.MC_LOG || '/tmp/mc/log.txt';
const until = async (fn, ms = 30000) => { const t = Date.now(); for (;;) { try { const v = await fn(); if (v) return v; } catch {} if (Date.now() - t > ms) return false; await sleep(400); } };
(async () => {
  const s = await start(0), base = `http://127.0.0.1:${s.port}`;
  const call = async (m, p, b) => { const r = await fetch(base + '/api' + p, { method: m, headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN }, body: b ? JSON.stringify(b) : undefined }); let j = null; try { j = await r.json(); } catch {} return { status: r.status, body: j }; };
  const name = 'Cap' + (Date.now() % 10000);
  const bot = (await call('POST', '/bots', { name: 'Cap', host: '127.0.0.1', port: 25565, username: name, version: process.env.MC_VERSION || '1.21.4' })).body;
  await call('POST', `/bots/${bot.id}/start`); const ses = sessions.get(bot.id);
  assert(await until(() => ses.status.needsHuman === 'captcha', 40000), 'app never asked a human for the captcha; logs: ' + JSON.stringify(ses.logs.slice(-5).map((l) => l.msg)));
  const png = await until(async () => { const r = await fetch(`${base}/api/bots/${bot.id}/captcha`, { headers: { 'x-admin-token': ADMIN_TOKEN } }); const j = await r.json(); return j.png ? Buffer.from(j.png, 'base64') : null; }, 15000);
  assert(png && png.length > 200 && png.slice(1, 4).toString() === 'PNG', 'captcha image not served'); fs.writeFileSync(process.env.CAP_PNG || '/tmp/captcha-shown.png', png);
  console.log(`[PASS] app shows the captcha to a human (PNG ${png.length} B)`);
  const codeOf = () => { const m = fs.readFileSync(LOG, 'utf8').match(new RegExp('CAP-CODE ' + name + ' (\\d{4})')); return m && m[1]; };
  const code = await until(codeOf, 10000); assert(code, 'no code in server log');
  // wrong answer first: the server refuses, the bot must stay connected and still wait for the human
  assert.equal((await call('POST', `/bots/${bot.id}/captcha`, { answer: code === '0000' ? '1111' : '0000' })).status, 200);
  assert(await until(() => ses.logs.some((l) => /Wrong captcha/.test(l.msg)), 10000), 'server did not answer the wrong code');
  assert(ses.status.connected, 'bot dropped after a wrong answer'); console.log('[PASS] wrong answer: server says wrong, bot stays connected and waits');
  assert.equal((await call('POST', `/bots/${bot.id}/captcha`, { answer: code })).status, 200);
  assert(await until(() => ses.logs.some((l) => /Captcha passed/.test(l.msg)), 15000), 'no "Captcha passed" from the server');
  assert(await until(() => ses.status.needsHuman !== 'captcha', 10000), 'app still shows the captcha after it passed');
  console.log('[PASS] human types the right code: server accepts it, app clears the captcha prompt, chat message received');
  await sleep(3000);
  const inv = (op, a) => call('POST', `/bots/${bot.id}/inv/${op}`, a || {});
  const pos = (await inv('position')).body, vit = (await inv('vitals')).body, it = (await inv('inventory')).body;
  assert(Number.isFinite(pos.x) && vit.health > 0 && Array.isArray(it.items), JSON.stringify([pos, vit]));
  assert(ses.status.connected, 'bot not connected after the captcha');
  const held = (it.items || []).find((x) => x && /map/i.test(x.name || x.type || '')); assert(!held, 'captcha map should be gone from the hand');
  const x0 = pos.x; await inv('control', { key: 'forward', on: true }); await sleep(1200); await inv('control', { key: 'forward', on: false }); await sleep(500);
  const p2 = (await inv('position')).body; assert(Math.hypot(p2.x - x0, p2.z - pos.z) > 0.3, 'bot did not walk after the captcha');
  console.log('[PASS] after the captcha: connected, position + health + inventory readable, bot walks');
  sessions.get(bot.id).stop(); await sleep(500); process.exit(0);
})().catch((e) => { console.log('[FAIL]', e.stack.split('\n').slice(0, 3).join(' | ')); process.exit(1); });
