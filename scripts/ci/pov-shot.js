'use strict';
// CI only: starts a bot with the 3D viewer on the local Paper, opens the viewer and the dashboard in headless Chrome, saves PNGs in ci-out/.
const { spawn } = require('child_process'), fs = require('fs'), WebSocket = require('ws');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fifo = (c) => fs.writeFileSync('/tmp/mc/in.fifo', c + '\n', { flag: 'a' });
(async () => {
  fs.mkdirSync('ci-out', { recursive: true });
  const dir = fs.mkdtempSync('/tmp/pov-');
  const mgr = spawn('node', ['manager.js'], { env: { ...process.env, AFK_DATA: dir, AFK_DB: dir + '/b.db', PORT: '3111' }, stdio: ['ignore', 'pipe', 'pipe'] });
  await sleep(4000); const tok = fs.readFileSync(dir + '/admin-token', 'utf8').trim(), base = 'http://127.0.0.1:3111';
  const api = (m, p, b) => fetch(base + '/api' + p, { method: m, headers: { 'content-type': 'application/json', 'x-admin-token': tok }, body: b ? JSON.stringify(b) : undefined }).then((r) => r.json());
  const bot = await api('POST', '/bots', { name: 'CI POV', host: '127.0.0.1', port: 25565, username: 'PovCI', version: process.env.MC_VERSION || '1.21.4', viewer: { on: true } });
  await api('POST', `/bots/${bot.id}/start`); let port = 0;
  for (let i = 0; i < 40 && !port; i++) { await sleep(1000); port = ((await api('GET', '/bots')).find((b) => b.id === bot.id).status || {}).viewerPort || 0; }
  console.log('viewer port', port); if (!port) { mgr.kill(); process.exit(1); }
  fifo('time set day'); fifo('gamerule doDaylightCycle false'); await sleep(8000);
  const chrome = spawn('google-chrome', ['--headless=new', '--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--remote-debugging-port=9333', '--window-size=1100,700', 'about:blank'], { stdio: 'ignore' });
  await sleep(5000);
  const tabs = await (await fetch('http://127.0.0.1:9333/json')).json(); const ws = new WebSocket(tabs.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r) => ws.on('open', r)); let id = 0; const pend = {};
  ws.on('message', (d) => { const j = JSON.parse(d); if (pend[j.id]) pend[j.id](j.result || { error: j.error }); });
  const cdp = (method, params = {}) => new Promise((r) => { const i = ++id; pend[i] = r; ws.send(JSON.stringify({ id: i, method, params })); });
  const shot = async (name) => { const s = await cdp('Page.captureScreenshot', { format: 'png' }); if (s.data) { fs.writeFileSync(`ci-out/${name}.png`, Buffer.from(s.data, 'base64')); console.log('saved', name); return true; } console.log('screenshot failed', JSON.stringify(s.error)); return false; };
  await cdp('Page.enable'); await cdp('Page.navigate', { url: `http://127.0.0.1:${port}/` }); await sleep(15000);
  const d = await cdp('Runtime.evaluate', { expression: "JSON.stringify({gl:!!document.createElement('canvas').getContext('webgl'),canvases:document.querySelectorAll('canvas').length})", returnByValue: true });
  console.log('viewer diag', JSON.stringify(d.result && d.result.value));
  const ok = await shot('viewer-3d');
  // tracers: spawn frozen mobs around the bot, switch tracers on, shoot again
  for (const d of ['^3 ^ ^4', '^-4 ^ ^6', '^6 ^ ^-3']) fifo(`execute at PovCI run summon zombie ${d.replace(/\^/g, '^')} {NoAI:1b,Silent:1b,PersistenceRequired:1b}`);
  fifo('execute at PovCI run summon villager ^ ^ ^8 {NoAI:1b}'); await sleep(1500);
  console.log('tracers', JSON.stringify(await api('POST', `/bots/${bot.id}/inv/tracers`, { on: true }))); await sleep(4000); await shot('viewer-tracers');
  // zoom: scroll wheel on the orbit camera
  for (let i = 0; i < 8; i++) { await cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 550, y: 280, deltaX: 0, deltaY: -300 }); await sleep(200); } await sleep(2000); await shot('viewer-zoom');
  // free-fly camera: lift off the bot, look down at it, move sideways
  console.log('freecam', JSON.stringify(await api('POST', `/bots/${bot.id}/inv/freecam`, { on: true, up: 10, forward: -3, pitch: -50 }))); await sleep(500);
  console.log('freecam', JSON.stringify(await api('POST', `/bots/${bot.id}/inv/freecam`, { on: true, right: 4 }))); await sleep(4000); await shot('viewer-freecam');
  await cdp('Page.navigate', { url: base + '/' }); await sleep(1500);
  await cdp('Runtime.evaluate', { expression: `sessionStorage.setItem('tok', ${JSON.stringify(tok)}); location.reload()` }); await sleep(3000);
  await cdp('Runtime.evaluate', { expression: "document.querySelector('.bot').click(); document.querySelectorAll('details').forEach(d=>d.open=true); typeof mapGo==='function'&&mapGo();" }); await sleep(3000);
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1200, height: 2000, deviceScaleFactor: 1, mobile: false }); await shot('dashboard');
  chrome.kill(); mgr.kill(); process.exit(ok ? 0 : 2);
})().catch((e) => { console.log('pov-shot error', e.message); process.exit(1); });
