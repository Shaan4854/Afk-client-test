'use strict';
// MANUAL probe (workflow_dispatch only). The owner asked for the three servers he plays on to be tested:
// one server-list ping and ONE offline login attempt per server with a random throwaway name, then disconnect.
// No chat, no captcha answers, no retries. Prints what each server did (spawned / kicked reason / silence).
const fs = require('fs'), os = require('os'), path = require('path');
process.env.AFK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'afkreal-'));
const db = require('../src/manager/db'), S = require('../src/manager/sessions'), { resolveMcSrv } = require('../src/srv');
const mc = require('minecraft-protocol');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HOSTS = (process.env.HOSTS || 'play.battlepie.net,play.blockfun.gg').split(',');
(async () => {
  const summary = [];
  for (const host of HOSTS) {
    console.log(`\n===== ${host} =====`);
    let target = { host, port: 25565 };
    try { const r = await resolveMcSrv(host); if (r.length) target = { host: r[0].name, port: r[0].port }; console.log('SRV:', JSON.stringify(r)); } catch (e) { console.log('SRV error', e.message); }
    try { const p = await mc.ping({ host: target.host, port: target.port, closeTimeout: 8000 }); console.log('PING:', JSON.stringify({ version: p.version, players: p.players && { online: p.players.online, max: p.players.max } })); } catch (e) { console.log('PING failed:', e.code || e.message); }
    const b = db.create({ host, port: 25565, username: 'Probe' + Math.floor(1000 + Math.random() * 9000), version: '1.21.4' });
    const s = S.get(b.id); const t0 = Date.now(); await s.start();
    let verdict = 'SILENT: no answer within 50s';
    while (Date.now() - t0 < 50000) {
      await sleep(1000);
      const logs = s.logs.map((l) => l.msg);
      if (s.status && s.status.needsHuman) {
        await sleep(2500);
        const st = s.status, c = st.captcha || {};
        console.log('CAPTCHA needsHuman=' + st.needsHuman + ' captchaKeys=' + JSON.stringify(Object.keys(c)) + ' png=' + (c.png ? Buffer.from(c.png, 'base64').length + ' bytes' : 'none') + ' text=' + JSON.stringify(c.text || c.prompt || null));
        if (c.png) { fs.mkdirSync('captcha-out', { recursive: true }); fs.writeFileSync('captcha-out/' + host + '.png', Buffer.from(c.png, 'base64')); }
        verdict = 'CAPTCHA REQUESTED (' + (c.png ? 'map image captured' : 'no image in status') + '), not answered'; break;
      }
      if (s.status && s.status.connected) { verdict = 'JOINED (spawned in the world)'; await sleep(4000); break; }
      const bad = logs.find((l) => /Kicked:|Disconnected:|\[!\] Error/.test(l));
      if (bad) { verdict = 'ENDED: ' + bad; await sleep(1500); break; }
    }
    console.log('--- bot log ---'); console.log(s.logs.map((l) => l.msg).join('\n')); console.log('VERDICT', host, '=>', verdict);
    summary.push(host + ' => ' + verdict);
    try { s.stop(); } catch {} await sleep(1500);
  }
  console.log('\n===== SUMMARY =====\n' + summary.join('\n'));
  await S.stopAllAndWait(); process.exit(0);
})().catch((e) => { console.log('[FAIL]', e.stack || e.message); process.exit(1); });
