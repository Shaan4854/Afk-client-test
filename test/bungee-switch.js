'use strict';
// Real BungeeCord (local, in CI) in front of the local Paper. The bot joins through the proxy, then runs /server lifesteal.
// Records what the bot logs and what the proxy logs. Own local server only.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
process.env.AFK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'afkb-'));
const db = require('../src/manager/db'), S = require('../src/manager/sessions');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms) => { const t = Date.now(); while (Date.now() - t < ms) { if (f()) return true; await sleep(300); } return false; };
(async () => {
  const b = db.create({ host: '127.0.0.1', port: 25577, username: 'AfkBungee' + (Date.now() % 1000), version: process.env.MC_VERSION || '1.21.4' });
  const s = S.get(b.id); await s.start();
  const L = () => s.logs.map((l) => l.msg);
  assert(await until(() => L().some((l) => /Spawned as/.test(l)), 40000), 'bot did not spawn through the proxy');
  console.log('[PASS] bot joined through BungeeCord');
  await sleep(4000);
  const mark = L().length; s.sys('--- /server lifesteal sent ---'); s.command('/server lifesteal');
  await sleep(+(process.env.SWITCH_WAIT || 30000));
  const after = L().slice(mark); console.log('--- bot log after /server lifesteal ---\n' + after.join('\n'));
  try { console.log('--- proxy log tail ---\n' + fs.readFileSync('/tmp/bc/log.txt', 'utf8').split('\n').filter((x) => !/plugin|module|extract|Extraction/i.test(x)).slice(-25).join('\n')); } catch {}
  const kicked = after.filter((l) => /Kicked|Disconnected/.test(l));
  assert.equal(kicked.length, 0, 'bot was kicked/disconnected by the server switch: ' + kicked.join(' | '));
  assert(s.status.connected !== false, 'bot not connected after the switch');
  console.log('[PASS] /server lifesteal switched without a kick or disconnect');
  await S.stopAllAndWait(); process.exit(0);
})().catch((e) => { console.log('[FAIL]', e.message); process.exit(1); });
