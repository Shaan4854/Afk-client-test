'use strict';
// Needs a server with Sonar map-captcha ALWAYS on 127.0.0.1:25565. A human supplies the answer via ANSWER_FILE.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
process.env.AFK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'afkc-'));
const sessions = require('../src/manager/sessions'), { start } = require('../src/manager/server'), { ADMIN_TOKEN } = require('../src/manager/crypto');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const s = await start(+process.env.PORT || 0), base = `http://127.0.0.1:${s.port}`;
  const call = async (m, p, b) => { const r = await fetch(base + '/api' + p, { method: m, headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json() }; };
  const bot = (await call('POST', '/bots', { name: 'C', host: '127.0.0.1', port: 25565, username: process.env.BOT_NAME || 'AfkCap', version: process.env.MC_VERSION || '1.21.8' })).body;
  // answer validation: nothing that could become a command
  for (const bad of ['/op me', 'a b', '', 'x'.repeat(17), '../x', 'a;b']) { const r = await call('POST', `/bots/${bot.id}/captcha`, { answer: bad }); assert.equal(r.status, 400, 'accepted ' + JSON.stringify(bad)); }
  console.log('[PASS] bad captcha answers rejected');
  await call('POST', `/bots/${bot.id}/start`);
  const ses = sessions.get(bot.id); let png = null;
  for (let i = 0; i < 40 && !png; i++) { await sleep(500); png = ses.status.captcha && ses.status.captcha.png; }
  assert(png, 'no captcha image reached the dashboard status'); assert.equal(ses.status.needsHuman, 'captcha');
  fs.writeFileSync(process.env.PNG_OUT || '/tmp/captcha.png', Buffer.from(png, 'base64'));
  console.log('[PASS] captcha image + needsHuman reached the dashboard status');
  if (process.env.HOLD) { console.log('HOLDING for answer/screenshot'); for (let i = 0; i < 600; i++) { await sleep(1000); if (fs.existsSync('/tmp/answer.txt')) break; } }
  if (fs.existsSync('/tmp/answer.txt')) {
    const ans = fs.readFileSync('/tmp/answer.txt', 'utf8').trim();
    assert.equal((await call('POST', `/bots/${bot.id}/captcha`, { answer: ans })).status, 200);
    let ok = false; for (let i = 0; i < 40 && !ok; i++) { await sleep(500); ok = ses.status.connected && !ses.status.needsHuman; }
    console.log(ok ? '[PASS] human answer accepted, joined, needsHuman cleared' : '[INFO] not joined after answer');
    console.log(ses.logs.slice(-12).map((l) => l.msg).join('\n'));
  }
  await call('POST', `/bots/${bot.id}/stop`); process.exit(0);
})().catch((e) => { console.log('[FAIL]', e.message); process.exit(1); });
