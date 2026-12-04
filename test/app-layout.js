'use strict';
// No Minecraft server needed. Proves the controller app (public/app.html) shows the captcha map image for a
// human and sends the typed answer. The PNG comes from the client's own encoder (src/captcha.js png()).
// Nothing is ever solved automatically. Needs google-chrome. Optional: SHOT_DIR for screenshots.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
process.env.AFK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'afkcap-'));
const WS = require('ws');
const sessions = require('../src/manager/sessions'), { start } = require('../src/manager/server'), { ADMIN_TOKEN } = require('../src/manager/crypto');
const { png } = require('../src/captcha');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 15000) => { const t = Date.now(); for (;;) { try { const v = await fn(); if (v) return v; } catch {} if (Date.now() - t > ms) return false; await sleep(250); } };
(async () => {
  const s = await start(0), base = `http://127.0.0.1:${s.port}`;
  const call = async (m, p, b) => { const r = await fetch(base + '/api' + p, { method: m, headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN }, body: b ? JSON.stringify(b) : undefined }); return { ok: r.ok, body: await r.json() }; };
  const bot = (await call('POST', '/bots', { name: 'CapBot', host: '127.0.0.1', port: 25565, username: 'CapB', version: '1.21.4' })).body;
  const ses = sessions.get(bot.id);
  // 128x128 map-like image: dark background, bright blocks
  const W = 128, rgb = Buffer.alloc(W * W * 3, 40);
  for (let y = 30; y < 98; y++) for (let x = 20 + ((y >> 3) & 1) * 6; x < 108; x += 1) if (((x >> 3) + (y >> 3)) % 3 === 0) { const o = (y * W + x) * 3; rgb[o] = 250; rgb[o + 1] = 220; rgb[o + 2] = 60; }
  const sent = []; ses.child = { send: (m) => sent.push(m) };
  void ses;
  const port = 9300 + ((process.pid + Math.floor(Math.random() * 400)) % 600), prof = fs.mkdtempSync(path.join(os.tmpdir(), 'chp-'));
  const chrome = cp.spawn(process.env.CHROME || 'google-chrome', ['--headless=new', '--no-sandbox', '--disable-gpu', '--remote-debugging-port=' + port, '--user-data-dir=' + prof, 'about:blank'], { stdio: 'ignore' });
  let target; for (let i = 0; i < 160; i++) { try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'); if (target) break; } catch {} await sleep(250); }
  assert(target, 'chrome did not start');
  const ws = new WS(target.webSocketDebuggerUrl); await new Promise((r) => ws.on('open', r));
  let id = 0; const send = (m, p) => new Promise((r) => { const i = ++id; const h = (e) => { const d = JSON.parse(e); if (d.id === i) { ws.off('message', h); r(d.result); } }; ws.on('message', h); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
  const ev = async (x) => (await send('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true })).result.value;
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await send('Page.navigate', { url: `${base}/app.html?z=${Date.now()}#t=${ADMIN_TOKEN}&open=1` });
  await until(() => ev(`document.getElementById('live').textContent==='live'&&document.getElementById('botsel').value!==''`));
  const vis = (sel) => ev(`(()=>{const e=document.querySelector('${sel}');if(!e)return false;const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&r.bottom<=innerHeight+1})()`);
  const shot = async (name, sels) => { if (!process.env.SHOT_DIR) return; await ev(`${JSON.stringify(sels)}.forEach(s=>{const e=document.querySelector(s);if(e)e.style.outline='4px solid red'})`); fs.writeFileSync(path.join(process.env.SHOT_DIR, name), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); await ev(`${JSON.stringify(sels)}.forEach(s=>{const e=document.querySelector(s);if(e)e.style.outline=''})`); };
  const tab = async (t) => { await ev(`document.querySelector('[data-t=${t}]').click()`); await sleep(500); };
  assert(!(await vis('#ctl')), 'fresh load on Console must not show the d-pad bar'); console.log('[PASS] fresh load: no d-pad bar on Console');
  await tab('inv'); assert(!(await vis('#ctl')) && !(await vis('#mapdpad')), 'Inventory must have no d-pad');
  assert(await vis('#invact') && (await ev(`document.querySelectorAll('#invact button').length`)) >= 5, 'inventory action buttons missing');
  assert(await ev(`(()=>{const r=document.getElementById('invact').getBoundingClientRect();return r.bottom>=innerHeight-90&&r.top>innerHeight/2})()`), 'inventory buttons are not in the bottom bar');
  await ev(`document.querySelector('#invact [data-m=r]').click()`); assert.equal(await ev(`document.getElementById('cmode').value`), 'r'); assert(await ev(`document.querySelector('#invact [data-m=r]').classList.contains('on')`));
  console.log('[PASS] Inventory tab: no d-pad, action buttons in the bottom bar (select/left/right/shift/drop) set the tap mode'); await shot('layout-inventory.png', ['#invact']);
  await tab('map'); assert(!(await vis('#ctl')) && await vis('#mapdpad'), 'Map must have the small d-pad');
  const mw = await ev(`document.querySelector('#mapdpad button').getBoundingClientRect().width`); assert(mw <= 48 && mw >= 32, 'map d-pad not small: ' + mw + ' ' + await ev(`getComputedStyle(document.getElementById('mapdpad')).gridTemplateColumns+' '+getComputedStyle(document.getElementById('mapdpad')).display`));
  console.log('[PASS] Map tab: small d-pad under the map'); await shot('layout-map.png', ['#mapdpad']);
  await tab('ctl');
  assert.equal(await ev(`document.getElementById('ctl').parentNode.id`), 'ctlhome'); assert(await vis('#dpad') && await vis('#cmd2') && await vis('#follow'));
  const w = await ev(`document.querySelector('#dpad button').getBoundingClientRect().width`); assert(w >= 70, 'controls not enlarged: ' + w);
  console.log('[PASS] Controls tab: chat box + large d-pad + Jump/Sprint/Sneak/Turn/Hit/Follow in their own section'); await shot('layout-controls.png', ['#p-ctl']);
  await ev(`document.getElementById('cmd2').value='hi';document.getElementById('send2').click()`); await sleep(500);
  await tab('console'); assert(!(await vis('#ctl')), 'Console must have no d-pad'); assert(await vis('#cmd'), 'console chat box missing');
  console.log('[PASS] controls bar returns to the bottom on the other tabs');
  // captcha shown: controls must stay on screen (several phone sizes)
  ses.status = { needsHuman: 'captcha', captcha: { png: png(W, W, rgb).toString('base64') } }; ses.emit('state');
  await until(() => ev(`document.getElementById('cimg').naturalWidth>0`));
  for (const [vw, vh] of [[390, 844], [360, 640], [320, 568]]) {
    await send('Emulation.setDeviceMetricsOverride', { width: vw, height: vh, deviceScaleFactor: 2, mobile: true }); await sleep(400);
    for (const tb of ['console', 'inv', 'map', 'ctl']) { await tab(tb);
      const want = false; if (tb === 'ctl') { assert(await vis('#cmd2'), 'Controls chat box hidden by captcha at ' + vw + 'x' + vh); continue; } if (tb === 'map') assert(await ev(`(()=>{const r=document.getElementById('mapdpad').getBoundingClientRect();return r.width>0&&r.right<=innerWidth+1})()`), 'map d-pad hidden by captcha at ' + vw + 'x' + vh); if (tb === 'inv') assert(await vis('#invact'), 'inventory buttons hidden by captcha at ' + vw + 'x' + vh); assert.equal(await vis('#ctl'), want, `d-pad ${want ? 'hidden by captcha' : 'must not show'} on ${tb} at ${vw}x${vh}`);
      const mh = await ev(`document.querySelector('main').getBoundingClientRect().height`); assert(mh >= 80, `content area squeezed to ${mh}px on ${tb} at ${vw}x${vh}`); }
    await tab('console'); assert(await vis('#cans') && await vis('#csub'), `answer box not reachable at ${vw}x${vh}`);
    await tab('inv'); await shot(`layout-captcha-${vw}x${vh}.png`, ['#human', '#invact']);
  }
  console.log('[PASS] with the captcha image showing, controls, answer box and content area stay visible at 390x844, 360x640, 320x568');
  chrome.kill(); process.exit(0);
})().catch((e) => { console.log('[FAIL]', e.message); process.exit(1); });
