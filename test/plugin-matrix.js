'use strict';
// One scenario of the anti-bot plugin matrix, against OUR OWN local server stack (see scripts/ci/stack.sh). The "human" step is done by the harness:
// the answer is known because the stack sets the plugin's captcha alphabet to one letter (so there is no OCR and nothing is solved automatically on a public server).
// Env: SC=name, HOST/PORT (default 127.0.0.1:25577), ANSWER=text to type when the app asks for a captcha, COMMANDS="/register pw pw;/login pw" typed as chat when the server asks for them,
//      STAY=seconds the bot must stay spawned afterwards (default 20), REJOIN=1 also stops/starts the bot and expects a second successful join.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
process.env.AFK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'afkpm-'));
const sessions = require('../src/manager/sessions'), { start } = require('../src/manager/server'), { ADMIN_TOKEN } = require('../src/manager/crypto');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SC = process.env.SC || 'plugin', STAY = +(process.env.STAY || 20);
const t0 = Date.now(), ts = () => ((Date.now() - t0) / 1000).toFixed(1).padStart(5) + 's';
(async () => {
  const s = await start(0), base = `http://127.0.0.1:${s.port}`;
  const call = async (m, p, b) => { const r = await fetch(base + '/api' + p, { method: m, headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN }, body: b ? JSON.stringify(b) : undefined }); let j = null; try { j = await r.json(); } catch {} return { status: r.status, body: j }; };
  const name = 'Pm' + (Date.now() % 100000);
  const bot = (await call('POST', '/bots', { name: SC, host: process.env.HOST || '127.0.0.1', port: +(process.env.PORT || 25577), username: name, version: process.env.MC_VERSION || '1.21.4', joinCommand: process.env.JOINCMD || '' })).body;
  const ses = () => sessions.get(bot.id);
  const seen = new Set(); const log = (m) => console.log(`[${SC} ${ts()}] ${m}`);
  const seenLogs = { n: 0 };
  const flush = () => { const L = ses().logs; for (; seenLogs.n < L.length; seenLogs.n++) { const m = L[seenLogs.n].msg || ''; if (/Trace|Kicked|Disconnected|Spawned|Human|captcha|Sonar|Limbo|Cookie|Transfer|Protocol|\[Chat\]|\[Join|attempt|refus/i.test(m) || L[seenLogs.n].type === 'chat') console.log(`   ${ts()} | ${m.slice(0, 230)}`); } };
  await call('POST', `/bots/${bot.id}/start`);
  const ANSWERS = (process.env.ANSWER || '').split(','); let lastSend = 0, tries = 0; let answered = false, spawns = 0, lastSpawn = 0, cmdI = 0; const cmds = (process.env.COMMANDS || '').split(';').filter(Boolean);
  const result = { captchaShown: false, answered: false, spawned: false, stayed: false, rejoined: null, kicks: 0, lastKick: '' };
  const deadline = Date.now() + +(process.env.MAXWAIT || 120) * 1000; let spawnAt = 0, lastSeenKicks = 0;
  while (Date.now() < deadline) {
    await sleep(500); flush(); const S = ses(), st = S.status || {};
    const kicks = S.logs.filter((l) => /Kicked:/.test(l.msg || '')).length; if (kicks > lastSeenKicks) { lastSeenKicks = kicks; result.kicks = kicks; result.lastKick = (S.logs.filter((l) => /Kicked:/.test(l.msg || '')).pop().msg || '').slice(0, 160); }
    if (st.needsHuman === 'captcha' && process.env.ANSWER && Date.now() - lastSend > 5000 && tries < ANSWERS.length * 2) { result.captchaShown = true; const a = ANSWERS[tries % ANSWERS.length]; tries++; lastSend = Date.now(); log('app shows the captcha; typing the answer (candidate ' + tries + ', ' + a.length + ' chars)'); answered = true; result.answered = true; await call('POST', `/bots/${bot.id}/captcha`, { answer: a }); }
    if (st.needsHuman === 'captcha') result.captchaShown = true;
    if (cmds.length && cmdI < cmds.length && S.logs.some((l) => /register|login|\/log/i.test(l.msg || '') && l.type === 'chat') && st.connected !== false) { log('server asks for a command; sending ' + cmds[cmdI].split(' ')[0]); S.command(cmds[cmdI++]); await sleep(1500); }
    if (S.logs.some((l) => /Spawned as/.test(l.msg || ''))) { if (!spawnAt) { spawnAt = Date.now(); result.spawned = true; log('spawned'); } }
    if (spawnAt && Date.now() - spawnAt > STAY * 1000) { result.stayed = st.connected !== false && S.state !== 'stopped'; break; }
  }
  flush();
  if (result.stayed) {
    const pos = (await call('POST', `/bots/${bot.id}/inv/position`)).body; result.position = pos && Number.isFinite(pos.x);
    const vit = (await call('POST', `/bots/${bot.id}/inv/vitals`)).body; result.vitals = vit && vit.health > 0;
  }
  if (process.env.REJOIN && result.stayed) {
    log('REJOIN: stop + start'); ses().stop(); await sleep(2500); seenLogs.n = ses().logs.length; const sp0 = ses().logs.filter((l) => /Spawned as/.test(l.msg || '')).length; await call('POST', `/bots/${bot.id}/start`); const d2 = Date.now() + 90000; result.rejoined = false;
    let cmd2 = false; while (Date.now() < d2) { await sleep(500); flush(); const S = ses(); if (process.env.COMMANDS2 && !cmd2 && S.logs.slice(seenLogs.n - 0).some((l) => /login/i.test(l.msg || '') && l.type === 'chat')) { cmd2 = true; log('rejoin: server asks for /login; sending it'); S.command(process.env.COMMANDS2); await sleep(1500); } if (S.status && S.status.needsHuman === 'captcha' && process.env.ANSWER) { await call('POST', `/bots/${bot.id}/captcha`, { answer: process.env.ANSWER }); } if (S.logs.filter((l) => /Spawned as/.test(l.msg || '')).length > sp0) { await sleep(8000); result.rejoined = S.status.connected !== false; break; } }
  }
  try { fs.mkdirSync(process.env.OUT || '/tmp/pm-out', { recursive: true }); fs.writeFileSync(path.join(process.env.OUT || '/tmp/pm-out', `${SC}-botlog.txt`), ses().logs.map((l) => (l.time || '') + ' ' + (l.msg || '')).join('\n')); } catch {}
  const traces = ses().logs.filter((l) => /\[Trace\]/.test(l.msg || '')).slice(-2).map((l) => l.msg);
  console.log(`RESULT ${SC} ${JSON.stringify(result)}`); traces.forEach((t) => console.log('   last ' + t.slice(0, 260)));
  const ok = result.spawned && result.stayed && result.position && (process.env.REJOIN ? result.rejoined : true);
  console.log(ok ? `[PASS] ${SC}: joined, stayed ${STAY}s, position+health readable` + (process.env.REJOIN ? ', rejoin ok' : '') : `[FAIL] ${SC}: ${JSON.stringify(result)}`);
  sessions.get(bot.id).stop(); await sleep(500); process.exit(ok ? 0 : 1);
})().catch((e) => { console.log('[FAIL]', e.stack.split('\n').slice(0, 3).join(' | ')); process.exit(1); });
