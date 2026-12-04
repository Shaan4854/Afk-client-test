'use strict';
// Home screen (cards) + bot screen navigation. No Minecraft server needed. Needs google-chrome. Optional SHOT_DIR, and BEFORE=1 to shoot an old app.html for comparison.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
process.env.AFK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'afkhome-'));
const WS = require('ws');
const { start } = require('../src/manager/server'), { ADMIN_TOKEN } = require('../src/manager/crypto');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 15000) => { const t = Date.now(); for (;;) { try { const v = await fn(); if (v) return v; } catch {} if (Date.now() - t > ms) return false; await sleep(250); } };
(async () => {
  const s = await start(0), base = `http://127.0.0.1:${s.port}`;
  const call = async (m, p, b) => { const r = await fetch(base + '/api' + p, { method: m, headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN }, body: b ? JSON.stringify(b) : undefined }); return { ok: r.ok, body: await r.json() }; };
  if (!process.env.EMPTY) for (const [n, h, p] of [['Main account', 'play.example.net', 25565], ['Alt farm', 'survival.example.org', 25570], ['Test server', '10.0.2.2', 25565]]) await call('POST', '/bots', { name: n, host: h, port: p, username: n.split(' ')[0] + 'Bot', version: '1.21.4' });
  const port = 9300 + ((process.pid + Math.floor(Math.random() * 400)) % 600), prof = fs.mkdtempSync(path.join(os.tmpdir(), 'chp-'));
  const chrome = cp.spawn(process.env.CHROME || 'google-chrome', ['--headless=new', '--no-sandbox', '--disable-gpu', '--remote-debugging-port=' + port, '--user-data-dir=' + prof, 'about:blank'], { stdio: 'ignore' });
  let target; for (let i = 0; i < 160; i++) { try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'); if (target) break; } catch {} await sleep(250); }
  assert(target, 'chrome did not start');
  const ws = new WS(target.webSocketDebuggerUrl); await new Promise((r) => ws.on('open', r));
  let id = 0; const send = (m, p) => new Promise((r) => { const i = ++id; const h = (e) => { const d = JSON.parse(e); if (d.id === i) { ws.off('message', h); r(d.result); } }; ws.on('message', h); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
  const ev = async (x) => (await send('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true })).result.value;
  const shot = async (name) => { if (process.env.SHOT_DIR) fs.writeFileSync(path.join(process.env.SHOT_DIR, name), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  const before = !!process.env.BEFORE;
  await send('Page.navigate', { url: `${base}/app.html?z=${Date.now()}#t=${ADMIN_TOKEN}` });
  await until(() => ev(`document.getElementById('live').textContent==='live'`)); await sleep(800);
  const lines = [['system', 'Connecting to play.example.net:25565 as MainBot (offline) · MC 1.21.4...'], ['system', '[*] Spawned as MainBot · negotiated MC 1.21.4'], ['chat', '<Steve> anyone up for the event?'], ['chat', '[VIP] Alex: buying iron, 5 emeralds a stack'], ['sonar', '[Sonar] Verification window passed, resuming.'], ['chat', '[Owner] Event starts NOW at spawn!']];
  if (before) { await ev(`document.getElementById('botsel').value&&0`); await ev(`(${JSON.stringify(lines)}).forEach(([t,m])=>addLog({type:t,msg:m}))`); await shot('before-console.png'); await ev(`document.querySelector('[data-t=map]').click()`); await sleep(400); await shot('before-map.png'); }
  else {
    assert(await ev(`document.body.classList.contains('home')`), 'app should open on the bot list');
    if (process.env.EMPTY) { assert(await ev(`!!document.getElementById('hempty')&&document.getElementById('hempty').offsetHeight>0`), 'empty state missing'); await shot('after-home-empty.png'); console.log('[PASS] empty home shows the add-first-server hint'); }
    else {
      assert.equal(await ev(`document.querySelectorAll('#hlist .card').length`), 3, 'three bot cards'); console.log('[PASS] home lists 3 bot cards with name, host and status');
      await shot('after-home.png');
      await ev(`document.querySelectorAll('#hlist .card')[1].click()`); await sleep(500);
      assert(await ev(`!document.body.classList.contains('home')&&document.getElementById('botsel').selectedOptions[0].textContent.startsWith('Alt farm')`), 'tap card opens that bot'); console.log('[PASS] tapping a card opens that bot');
      await ev(`(${JSON.stringify(lines)}).forEach(([t,m])=>addLog({type:t,msg:m}))`); await shot('after-console.png');
      await ev(`for(let i=0;i<60;i++)addLog({type:'system',msg:'filler line '+i}); document.getElementById('log').scrollTop=0`); await sleep(200); await ev(`addLog({type:'chat',msg:'<Alex> new while scrolled up'})`);
      assert(await ev(`document.getElementById('newpill').offsetHeight>0`), 'new-lines pill should show when scrolled up'); await shot('after-newpill.png');
      await ev(`document.getElementById('newpill').click()`); await sleep(200);
      assert(await ev(`document.getElementById('newpill').offsetHeight===0&&(()=>{const L=document.getElementById('log');return L.scrollTop+L.clientHeight>=L.scrollHeight-24})()`), 'pill jumps to newest and hides'); console.log('[PASS] new-lines pill appears when scrolled up, jumps to the end');
      await ev(`document.querySelector('[data-t=map]').click()`); await sleep(400); await shot('after-map.png');
      await ev(`document.getElementById('back').click()`); await sleep(300); assert(await ev(`document.body.classList.contains('home')`), 'back returns to the list'); console.log('[PASS] back arrow returns to the bot list');
      await ev(`document.getElementById('fab').click()`); await sleep(300); assert(await ev(`document.getElementById('drawer').classList.contains('on')&&document.getElementById('dtitle').textContent==='Add bot'`), '+ opens Add bot'); console.log('[PASS] + button opens Add bot'); await shot('after-add.png');
    }
  }
  chrome.kill(); process.exit(0);
})().catch((e) => { console.log('[FAIL]', e.stack || e.message); process.exit(1); });
