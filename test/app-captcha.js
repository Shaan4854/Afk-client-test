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
(async () => {
  const s = await start(0), base = `http://127.0.0.1:${s.port}`;
  const call = async (m, p, b) => { const r = await fetch(base + '/api' + p, { method: m, headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN }, body: b ? JSON.stringify(b) : undefined }); return { ok: r.ok, body: await r.json() }; };
  const bot = (await call('POST', '/bots', { name: 'CapBot', host: '127.0.0.1', port: 25565, username: 'CapB', version: '1.21.4' })).body;
  const ses = sessions.get(bot.id);
  // 128x128 map-like image: dark background, bright blocks
  const W = 128, rgb = Buffer.alloc(W * W * 3, 40);
  for (let y = 30; y < 98; y++) for (let x = 20 + ((y >> 3) & 1) * 6; x < 108; x += 1) if (((x >> 3) + (y >> 3)) % 3 === 0) { const o = (y * W + x) * 3; rgb[o] = 250; rgb[o + 1] = 220; rgb[o + 2] = 60; }
  const sent = []; ses.child = { send: (m) => sent.push(m) };
  const port = 9300 + (process.pid % 500), prof = fs.mkdtempSync(path.join(os.tmpdir(), 'chp-'));
  const chrome = cp.spawn(process.env.CHROME || 'google-chrome', ['--headless=new', '--no-sandbox', '--disable-gpu', '--remote-debugging-port=' + port, '--user-data-dir=' + prof, 'about:blank'], { stdio: 'ignore' });
  let target; for (let i = 0; i < 40; i++) { try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'); if (target) break; } catch {} await sleep(250); }
  assert(target, 'chrome did not start');
  const ws = new WS(target.webSocketDebuggerUrl); await new Promise((r) => ws.on('open', r));
  let id = 0; const send = (m, p) => new Promise((r) => { const i = ++id; const h = (e) => { const d = JSON.parse(e); if (d.id === i) { ws.off('message', h); r(d.result); } }; ws.on('message', h); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
  const ev = async (x) => (await send('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true })).result.value;
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await send('Page.navigate', { url: `${base}/app.html?z=${Date.now()}#t=${ADMIN_TOKEN}` }); await sleep(3000);
  assert.equal(await ev(`document.getElementById('human').classList.contains('on')`), false, 'banner visible before any captcha');
  console.log('[PASS] no captcha banner while nothing is asked');
  ses.status = { needsHuman: 'captcha', captcha: { png: png(W, W, rgb).toString('base64') } };
  ses.emit('state'); await sleep(1500);
  const r = JSON.parse(await ev(`JSON.stringify({on:document.getElementById('human').classList.contains('on'),w:document.getElementById('cimg').naturalWidth,h:document.getElementById('cimg').naturalHeight,shown:getComputedStyle(document.getElementById('cimg')).display})`));
  assert(r.on && r.w === W && r.h === W && r.shown === 'block', 'captcha image not rendered: ' + JSON.stringify(r));
  console.log(`[PASS] map captcha renders as a ${r.w}x${r.h} image in the app banner`);
  if (process.env.SHOT_DIR) fs.writeFileSync(path.join(process.env.SHOT_DIR, 'app-captcha.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  await ev(`document.getElementById('cans').value='Ab12';document.getElementById('csub').click()`); await sleep(800);
  assert.deepEqual(sent.find((m) => m.type === 'captcha'), { type: 'captcha', answer: 'Ab12' });
  console.log('[PASS] typed answer reaches the bot as a human answer (nothing auto-solved)');
  ses.status = {}; ses.emit('state'); await sleep(800);
  assert.equal(await ev(`document.getElementById('human').classList.contains('on')`), false);
  console.log('[PASS] banner hides once the captcha is gone');
  // Settings tab
  await ev(`document.querySelector('[data-t=set]').click()`); await sleep(800);
  await ev(`document.getElementById('s_hit').checked=true;document.getElementById('s_join').value='/server survival';document.getElementById('s_hook').value='https://discord.com/api/webhooks/1/abc';document.getElementById('s_save').click()`); await sleep(1200);
  const b = (await call('GET', '/bots')).body.find((x) => x.id === bot.id);
  assert.equal(b.stop.onHit, true); assert.equal(b.joinCommand, '/server survival'); assert.equal(b.webhook, true);
  console.log('[PASS] Settings tab saves stop condition, join command and webhook (webhook stored, not echoed)');
  await ev(`(()=>{const c=document.querySelector('#togs input');c.checked=!c.checked;c.dispatchEvent(new Event('change'))})()`); await sleep(500);
  assert(sent.some((m) => m.type === 'toggle' && m.key === 'autoEatEnabled'));
  console.log('[PASS] Settings toggle sends the toggle to the bot');
  if (process.env.SHOT_DIR) fs.writeFileSync(path.join(process.env.SHOT_DIR, 'app-settings.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  chrome.kill(); process.exit(0);
})().catch((e) => { console.log('[FAIL]', e.message); process.exit(1); });
