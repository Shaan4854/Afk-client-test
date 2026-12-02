'use strict';
// Probe, not a gate: Sonar with the collision (gravity) and vehicle (boat) checks ALWAYS on and the map captcha NEVER. Own local Paper + Sonar only.
// Question: does the Node bot get past these checks and stay on the server? Prints the verdict and exits 0 either way. Sonar denylists the IP after a failed check: one run per server.
const fs = require('fs'), os = require('os'), path = require('path');
process.env.AFK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'afksc-'));
const db = require('../src/manager/db'), S = require('../src/manager/sessions');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const name = 'SonarChk' + (Date.now() % 1000);
  const b = db.create({ host: '127.0.0.1', port: 25565, username: name, version: process.env.MC_VERSION || '1.21.4' });
  const s = S.get(b.id); await s.start(); await sleep(50000);
  const logs = s.logs.map((l) => l.msg); const server = fs.existsSync('/tmp/mc/log.txt') ? fs.readFileSync('/tmp/mc/log.txt', 'utf8') : '';
  const joined = server.includes(name + ' joined the game');
  const connected = !!(s.status && s.status.connected);
  const sonar = server.split('\n').filter((l) => /sonar/i.test(l) && (l.includes(name) || /fail|denied|blacklist|kick/i.test(l))).slice(-6);
  const botSide = logs.filter((l) => /Sonar|Kicked|kick|disconnect|Human|Parked|Connecting/i.test(l)).slice(-8);
  const verdict = joined && connected && !s.status.needsHuman ? 'PASS' : 'FAIL';
  console.log(JSON.stringify({ test: 'sonar-gravity-vehicle', joined_real_server: joined, still_connected_after_50s: connected, needsHuman: s.status.needsHuman || null, verdict, server_sonar_lines: sonar, bot_log_tail: botSide }, null, 1));
  await S.stopAllAndWait(); process.exit(0);
})().catch((e) => { console.log('[ERROR]', e.message); process.exit(0); });
