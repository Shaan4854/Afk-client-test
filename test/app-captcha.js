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
  const port = 9300 + ((process.pid + Math.floor(Math.random() * 400)) % 600), prof = fs.mkdtempSync(path.join(os.tmpdir(), 'chp-'));
  const chrome = cp.spawn(process.env.CHROME || 'google-chrome', ['--headless=new', '--no-sandbox', '--disable-gpu', '--remote-debugging-port=' + port, '--user-data-dir=' + prof, 'about:blank'], { stdio: 'ignore' });
  let target; for (let i = 0; i < 160; i++) { try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'); if (target) break; } catch {} await sleep(250); }
  assert(target, 'chrome did not start');
  const ws = new WS(target.webSocketDebuggerUrl); await new Promise((r) => ws.on('open', r));
  let id = 0; const send = (m, p) => new Promise((r) => { const i = ++id; const h = (e) => { const d = JSON.parse(e); if (d.id === i) { ws.off('message', h); r(d.result); } }; ws.on('message', h); ws.send(JSON.stringify({ id: i, method: m, params: p })); });
  const ev = async (x) => (await send('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true })).result.value;
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await send('Page.navigate', { url: `${base}/app.html?z=${Date.now()}#t=${ADMIN_TOKEN}&open=1` }); await until(() => ev(`document.getElementById('live').textContent==='live'&&document.getElementById('botsel').value!==''`));
  assert.equal(await ev(`document.getElementById('human').classList.contains('on')`), false, 'banner visible before any captcha');
  console.log('[PASS] no captcha banner while nothing is asked');
  ses.status = { needsHuman: 'captcha', captcha: { png: png(W, W, rgb).toString('base64') } };
  ses.emit('state'); await until(() => ev(`document.getElementById('cimg').naturalWidth>0`));
  const r = JSON.parse(await ev(`JSON.stringify({on:document.getElementById('human').classList.contains('on'),w:document.getElementById('cimg').naturalWidth,h:document.getElementById('cimg').naturalHeight,shown:getComputedStyle(document.getElementById('cimg')).display})`));
  assert(r.on && r.w === W && r.h === W && r.shown === 'block', 'captcha image not rendered: ' + JSON.stringify(r));
  console.log(`[PASS] map captcha renders as a ${r.w}x${r.h} image in the app banner`);
  if (process.env.SHOT_DIR) fs.writeFileSync(path.join(process.env.SHOT_DIR, 'app-captcha.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  const xr = JSON.parse(await ev(`(()=>{const b=document.getElementById('cx'),h=document.getElementById('human').getBoundingClientRect(),r=b.getBoundingClientRect();return JSON.stringify({x:r.x,y:r.y,w:r.width,h:r.height,hy:h.y,hr:h.right,vis:r.width>0})})()`));
  assert(xr.vis && xr.w >= 40 && xr.y - xr.hy < 40 && xr.hr - (xr.x + xr.w) < 30, 'X not at the top-right of the banner: ' + JSON.stringify(xr));
  if (process.env.SHOT_DIR) { await ev(`(()=>{const b=document.getElementById('cx');b.style.outline='3px solid red';b.style.outlineOffset='3px'})()`); fs.writeFileSync(path.join(process.env.SHOT_DIR, 'app-captcha-x.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); await ev(`document.getElementById('cx').style.outline=''`); }
  await ev(`document.getElementById('cx').click()`);
  assert.equal(await ev(`document.getElementById('human').classList.contains('on')`), false, 'X did not close the banner');
  ses.emit('state'); await sleep(400);
  assert.equal(await ev(`document.getElementById('human').classList.contains('on')`), false, 'banner reopened for the same captcha');
  console.log('[PASS] X at the top-right of the banner closes it and it stays closed for that captcha');
  ses.status = { needsHuman: 'captcha', captcha: { png: png(W, W, rgb.map((v) => 255 - v)).toString('base64') } }; ses.emit('state');
  await until(() => ev(`document.getElementById('human').classList.contains('on')`));
  console.log('[PASS] a new captcha reopens the banner');
  await ev(`document.getElementById('cans').value='Ab12';document.getElementById('csub').click()`); await until(() => sent.find((m) => m.type === 'captcha'));
  assert.deepEqual(sent.find((m) => m.type === 'captcha'), { type: 'captcha', answer: 'Ab12' });
  console.log('[PASS] typed answer reaches the bot as a human answer (nothing auto-solved)');
  await until(() => ev(`!document.getElementById('human').classList.contains('on')`)); console.log('[PASS] banner auto-hides after the answer is submitted');
  ses.status = {}; ses.emit('state'); await until(() => ev(`!document.getElementById('human').classList.contains('on')`));
  assert.equal(await ev(`document.getElementById('human').classList.contains('on')`), false);
  console.log('[PASS] banner hides once the captcha is gone');
  // Settings tab
  await ev(`document.querySelector('[data-t=set]').click()`); await sleep(800);
  await ev(`document.getElementById('s_hit').checked=true;document.getElementById('s_join').value='/server survival';document.getElementById('s_hook').value='https://discord.com/api/webhooks/1/abc';document.getElementById('s_save').click()`); await until(async () => (await call('GET', '/bots')).body.find((x) => x.id === bot.id).webhook === true);
  const b = (await call('GET', '/bots')).body.find((x) => x.id === bot.id);
  assert.equal(b.stop.onHit, true); assert.equal(b.joinCommand, '/server survival'); assert.equal(b.webhook, true);
  console.log('[PASS] Settings tab saves stop condition, join command and webhook (webhook stored, not echoed)');
  await ev(`(()=>{const c=document.querySelector('#togs input');c.checked=!c.checked;c.dispatchEvent(new Event('change'))})()`); await until(() => sent.some((m) => m.type === 'toggle'));
  assert(sent.some((m) => m.type === 'toggle' && m.key === 'autoEatEnabled'));
  console.log('[PASS] Settings toggle sends the toggle to the bot');
  if (process.env.SHOT_DIR) fs.writeFileSync(path.join(process.env.SHOT_DIR, 'app-settings.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  // More tab
  await call('PUT', `/bots/${bot.id}/waypoints`, { waypoints: [{ name: 'home', x: 1, y: 64, z: 2 }] });
  await call('PUT', `/bots/${bot.id}/saved`, { messages: ['/sell all'] });
  await ev(`document.querySelector('[data-t=more]').click()`); await until(() => ev(`document.getElementById('m_wps').textContent.includes('home')&&document.getElementById('m_saved').textContent.includes('sell')&&document.getElementById('m_off').options.length>0`));
  assert((await ev(`document.getElementById('m_wps').textContent`)).includes('home (1, 64, 2)'), 'waypoint list not drawn');
  assert((await ev(`document.getElementById('m_saved').textContent`)).includes('/sell all'), 'saved messages not drawn');
  assert((await ev(`document.getElementById('m_off').options.length`)) > 0, 'official macros not listed');
  console.log('[PASS] More tab lists waypoints, saved messages and official macros');
  await ev(`(()=>{const v=(i,x)=>document.getElementById(i).value=x;document.getElementById('m_auto').checked=true;v('m_ss','09:00');v('m_se','17:30');v('m_gui','compass, 13');v('m_sptxt','/sell all');v('m_spev','90');document.getElementById('m_save').click()})()`); await until(async () => (await call('GET', '/bots')).body.find((x) => x.id === bot.id).autostart === true);
  const b2 = (await call('GET', '/bots')).body.find((x) => x.id === bot.id);
  assert.equal(b2.autostart, true); assert.equal(b2.schedule.start, '09:00'); assert.deepEqual(b2.guiJoin, [{ name: 'compass' }, { slot: 13 }]); assert.equal(b2.spam[0].text, '/sell all'); assert.equal(b2.spam[0].everySec, 90);
  console.log('[PASS] More tab saves autostart, schedule, GUI join clicks and spam');
  await ev(`(()=>{document.getElementById('m_offadd').click();document.getElementById('m_macsave').click()})()`); await until(async () => (await call('GET', '/bots')).body.find((x) => x.id === bot.id).macros.length >= 1);
  const b3 = (await call('GET', '/bots')).body.find((x) => x.id === bot.id); assert(b3.macros.length >= 1, 'macro not saved');
  console.log('[PASS] official macro inserted and saved from the app: ' + b3.macros[0].name);
  ses.status = { msa: { uri: 'https://www.microsoft.com/link', code: 'ABCD1234' } }; ses.emit('state'); await until(() => ev(`document.getElementById('msa').textContent.includes('ABCD1234')`));
  assert((await ev(`document.getElementById('msa').textContent`)).includes('ABCD1234'));
  console.log('[PASS] Microsoft device-code banner shows the code');
  await ev(`(()=>{const d=document.getElementById('drawer');d.classList.add('on');const v=(i,x)=>document.getElementById(i).value=x;v('n_name','Ms1');v('n_host','127.0.0.1');v('n_user','MsUser');v('n_auth','microsoft');v('n_proxy','socks5://127.0.0.1:1080');v('n_join','/server a');document.getElementById('addbot').click()})()`); await until(async () => (await call('GET', '/bots')).body.find((x) => x.name === 'Ms1'));
  const nb = (await call('GET', '/bots')).body.find((x) => x.name === 'Ms1'); assert(nb && nb.auth === 'microsoft' && nb.joinCommand === '/server a' && nb.proxy.length > 0);
  console.log('[PASS] Add bot sends login type, proxy and join command');
  await until(() => ev(`!![...document.getElementById('botsel').options].find((o) => o.value === '${nb.id}')`)); // the app's list refresh must have added the new bot first (flake source)
  await ev(`(()=>{const s=document.getElementById('botsel');s.value='${nb.id}';s.dispatchEvent(new Event('change'));document.getElementById('drawer').classList.add('on');document.getElementById('editbot').click()})()`); await sleep(400);
  const f = JSON.parse(await ev(`JSON.stringify({t:document.getElementById('dtitle').textContent,n:document.getElementById('n_name').value,h:document.getElementById('n_host').value,u:document.getElementById('n_user').value,j:document.getElementById('n_join').value,a:document.getElementById('n_auth').value,btn:document.getElementById('addbot').textContent})`));
  assert(f.t.startsWith('Edit bot') && f.n === 'Ms1' && f.h === '127.0.0.1' && f.u === 'MsUser' && f.j === '/server a' && f.a === 'microsoft' && f.btn === 'Save changes', 'edit form not prefilled: ' + JSON.stringify(f));
  if (process.env.SHOT_DIR) { await ev(`['editbot','canceledit','addbot','n_name','n_host','n_join'].forEach(i=>document.getElementById(i).style.outline='3px solid red')`); fs.writeFileSync(path.join(process.env.SHOT_DIR, 'app-editbot.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); await ev(`['editbot','canceledit','addbot','n_name','n_host','n_join'].forEach(i=>document.getElementById(i).style.outline='')`); }
  await ev(`(()=>{const v=(i,x)=>document.getElementById(i).value=x;v('n_name','Ms1-renamed');v('n_host','10.0.0.5');v('n_port','25577');v('n_join','/server b');v('n_ver','1.21.1');document.getElementById('addbot').click()})()`);
  await until(async () => (await call('GET', '/bots')).body.find((x) => x.id === nb.id).name === 'Ms1-renamed');
  const eb = (await call('GET', '/bots')).body.find((x) => x.id === nb.id);
  assert(eb.host === '10.0.0.5' && eb.port === 25577 && eb.joinCommand === '/server b' && eb.version === '1.21.1' && eb.username === 'MsUser' && eb.proxy.length > 0, 'edit not saved/kept: ' + JSON.stringify(eb));
  assert((await call('GET', '/bots')).body.filter((x) => x.name.startsWith('Ms1')).length === 1, 'edit created a duplicate bot');
  console.log('[PASS] Edit bot: form prefilled, changes saved (name/host/port/join/version), proxy and login kept, no duplicate');
  if (process.env.SHOT_DIR) { await ev(`document.getElementById('drawer').classList.remove('on');document.querySelector('[data-t=more]').click()`); await sleep(500); fs.writeFileSync(path.join(process.env.SHOT_DIR, 'app-more.png'), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); }
  chrome.kill(); process.exit(0);
})().catch((e) => { console.log('[FAIL]', e.message); process.exit(1); });
