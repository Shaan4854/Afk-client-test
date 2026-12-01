'use strict';
// Needs Sonar map-captcha ALWAYS with a short max-duration. Nobody answers: the bot must park, not retry.
// Sonar denylists the local IP after a failed verification: restart the test server between runs.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
process.env.AFK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'afkp-'));
const db = require('../src/manager/db'), S = require('../src/manager/sessions');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const b = db.create({ host: '127.0.0.1', port: 25565, username: 'AfkPark' + (Date.now() % 1000), version: process.env.MC_VERSION || '1.21.8' });
  const s = S.get(b.id); await s.start(); await sleep(45000);
  const logs = s.logs.map((l) => l.msg); if (process.env.V) console.log(logs.join('\n'));
  assert(logs.some((l) => /\[Human\] Parked/.test(l)), 'bot did not park');
  const i0 = logs.findIndex((l) => /\[Human\] The server asks/.test(l));
  assert.equal(logs.slice(i0).filter((l) => /Connecting to/.test(l)).length, 0, 'bot reconnected after captcha kick');
  assert.equal(s.status.needsHuman, 'captcha');
  console.log('[PASS] unanswered captcha: parked, needsHuman=captcha, no reconnect after the kick (no retry spam)');
  await S.stopAllAndWait(); process.exit(0);
})().catch((e) => { console.log('[FAIL]', e.message); process.exit(1); });
