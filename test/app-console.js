'use strict';
// Console renders chat like Minecraft (colors, bold, italic, underline, hex, click) and keeps internal lines in a Debug log view. No Minecraft server needed. Needs google-chrome. Optional SHOT_DIR, and BEFORE=1 to shoot an old app.html for comparison.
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
  const ev = async (x) => { const r = await send('Runtime.evaluate', { expression: x, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) console.log('JSERR', JSON.stringify(r.exceptionDetails).slice(0, 400)); return r.result.value; };
  const shot = async (name) => { if (process.env.SHOT_DIR) fs.writeFileSync(path.join(process.env.SHOT_DIR, name), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); };
  await send('Page.navigate', { url: `${base}/app.html?z=${Date.now()}#t=${ADMIN_TOKEN}` });
  await until(() => ev(`document.getElementById('live').textContent==='live'`)); await sleep(800);
  await ev(`document.querySelectorAll('#hlist .card')[0].click()`); await sleep(500);
  const comp = { x: [{ t: '[VIP] ', c: 'gold', b: true }, { t: 'Steve', c: '#ff5555', u: true, k: { a: 'suggest_command', v: '/msg Steve ' } }, { t: ': hello ', c: 'white' }, { t: 'italic green', c: 'green', i: true }] };
  await ev(`(${JSON.stringify([
    { type: 'system', msg: '[Version] Auto-detected from server ping: 1.21.4', time: '10:00:00' },
    { type: 'system', msg: '[Trace] phase=play; last packets: login, position', time: '10:00:01' },
    { type: 'chat', msg: '[VIP] Steve: hello italic green', comp },
    { type: 'chat', msg: '§6§lServer §r§7» §x§1§2§a§b§f§fHex blue §nunderlined§r plain', motd: '§6§lServer §r§7» §x§1§2§a§b§f§fHex blue §nunderlined§r plain' },
    { type: 'system', msg: '[Protocol] Could not decode world_particles ... skipping', time: '10:00:02' },
    { type: 'error', msg: '[!] Kicked: You are not whitelisted', time: '10:00:03' },
  ])}).forEach(l=>addLog(l))`); await sleep(300);
  assert.equal(await ev(`document.querySelectorAll('#log > div').length`), 2, 'default view must show only the two chat lines, no internal lines');
  assert(!(await ev(`document.getElementById('log').textContent`)).match(/Trace|Version|Protocol|Kicked/), 'internal lines leaked into the chat view');
  const st = await ev(`(()=>{const sp=[...document.querySelectorAll('#log span')];const f=t=>sp.find(x=>x.firstChild&&x.firstChild.nodeType===3&&x.textContent===t);const g=t=>{const e=f(t);if(!e)return null;const c=getComputedStyle(e);return{color:c.color,w:c.fontWeight,i:c.fontStyle,td:c.textDecorationLine}};return{vip:g('[VIP] '),steve:g('Steve'),it:g('italic green'),srv:g('Server '),hex:g('Hex blue '),und:g('underlined'),clk:!!document.querySelector('#log .clk')}})()`);
  console.log(JSON.stringify(st));
  assert(st.vip.color === 'rgb(255, 170, 0)' && Number(st.vip.w) >= 700, 'gold bold prefix');
  assert(st.steve.color === 'rgb(255, 85, 85)' && /underline/.test(st.steve.td), 'hex-colored underlined name'); assert(st.clk, 'click text is clickable');
  assert(st.it.color === 'rgb(85, 255, 85)' && st.it.i === 'italic', 'italic green');
  assert(st.srv.color === 'rgb(255, 170, 0)' && Number(st.srv.w) >= 700, 'section-sign gold bold'); assert(st.hex.color === 'rgb(18, 171, 255)', 'section-sign hex colour'); assert(/underline/.test(st.und.td), 'section-sign underline');
  console.log('[PASS] chat view shows only chat, with Minecraft colours, bold, italic, underline, hex and a clickable name');
  assert(/Kicked: You are not whitelisted/.test(await ev(`document.getElementById('statusline').textContent`)), 'status bar shows the kick'); console.log('[PASS] one short status line shows the kick, not in the chat stream');
  await ev(`addLog({type:'sonar',msg:'[Sonar] Verification window passed — resuming.',time:'10:00:09'})`); const sl = await ev(`document.getElementById('statusline').textContent`); assert(!/Captcha needed/.test(sl), 'a passed verification window must not say Captcha needed: ' + sl); console.log('[PASS] "Verification window passed" no longer shows a false Captcha needed');
  // Copy log button: stub the logs endpoint, press it, the text (header + lines incl. the [Trace] line) must land in the fallback box
  const cpy = await ev(`(async()=>{window.sel=window.sel||'1';sel='1';window.__logsFetch=(m,p)=>Promise.resolve({logs:[{time:'10:00:01',msg:'[Trace] phase=configuration; last packets: >login_acknowledged 0.4s <disconnect[configuration]'},{time:'10:00:02',msg:'Kicked: blank'}]});const t=await window.copyDebugLog();return {t:t,box:document.getElementById('dbgbox').value,btn:document.getElementById('dbgcopy').textContent}})()`);
  assert(cpy && /\[Trace\] phase=configuration/.test(cpy.t) && /Kicked: blank/.test(cpy.t) && cpy.t === cpy.box && /^AFK client debug log/.test(cpy.t), 'Copy log must build header + all lines: ' + JSON.stringify(cpy)); console.log('[PASS] Copy log button builds the full log text (header, [Trace] line, kick) for sharing');
  await shot('console-chat.png');
  await ev(`document.getElementById('steve')||document.querySelector('#log .clk').click()`); assert.equal(await ev(`document.getElementById('cmd').value`), '/msg Steve ', 'click fills the chat box'); console.log('[PASS] clicking the name puts /msg Steve into the chat box');
  await ev(`document.getElementById('dbgtgl').click()`); await sleep(300);
  assert(/Trace/.test(await ev(`document.getElementById('log').textContent`)) && /Protocol/.test(await ev(`document.getElementById('log').textContent`)), 'debug view must show internal lines');
  await shot('console-debug.png'); console.log('[PASS] Debug log toggle shows the internal lines (off by default)');
  chrome.kill(); process.exit(0);
})().catch((e) => { console.log('[FAIL]', e.stack || e.message); process.exit(1); });
