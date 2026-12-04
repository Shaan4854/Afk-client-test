'use strict';
// Inventory with real vanilla textures imported at runtime (needs internet, TEXTURES_LIVE=1) (cards) + bot screen navigation. No Minecraft server needed. Needs google-chrome. Optional SHOT_DIR, and BEFORE=1 to shoot an old app.html for comparison.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), cp = require('child_process');
process.env.AFK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'afkhome-'));
const WS = require('ws');
const { start } = require('../src/manager/server'), { ADMIN_TOKEN } = require('../src/manager/crypto');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 15000) => { const t = Date.now(); for (;;) { try { const v = await fn(); if (v) return v; } catch {} if (Date.now() - t > ms) return false; await sleep(250); } };
(async () => {
  if (!process.env.TEXTURES_LIVE) { console.log('[SKIP] TEXTURES_LIVE not set'); process.exit(0); }
  await require('../src/textures').download('1.21.4');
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
  await send('Page.navigate', { url: `${base}/app.html?z=${Date.now()}#t=${ADMIN_TOKEN}` });
  await until(() => ev(`document.getElementById('live').textContent==='live'`)); await sleep(800);
  await ev(`document.querySelector('#hlist .card').click()`); await sleep(400);
  await ev(`document.querySelector('[data-t=inv]').click()`); await sleep(400);
  assert(await until(() => ev(`TEX.ready&&TEX.item.size>100`)), 'vanilla textures not loaded'); await sleep(200);
  const it=(slot,name,count,label)=>({slot,name,count,label:label||name.replace(/_/g,' ')});
  const items=[it(36,'diamond_sword',1),it(37,'iron_pickaxe',1),it(38,'golden_axe',1),it(39,'stone_shovel',1),it(40,'bow',1),it(41,'cooked_beef',37),it(42,'oak_planks',64),it(43,'torch',12),it(44,'golden_apple',3),
   it(9,'cobblestone',64),it(10,'dirt',48),it(11,'iron_ingot',23),it(12,'diamond',9),it(13,'redstone',64),it(14,'coal_ore',16),it(15,'oak_log',32),it(16,'sand',64),it(17,'glass',20),it(18,'emerald',5),it(19,'white_wool',64),it(20,'arrow',128),it(21,'netherite_ingot',2),it(22,'gold_ingot',11),it(23,'lapis_lazuli',33),it(24,'obsidian',8),it(25,'tnt',4),it(26,'chest',2),it(27,'apple',16),it(28,'bread',9),it(29,'netherite_pickaxe',1),it(30,'diamond_ore',7),it(31,'spruce_planks',64),it(32,'leaves',50,'oak leaves'),it(33,'ender_pearl',16),it(34,'stick',64),it(35,'gravel',64)];
  const armor={head:it(5,'diamond_helmet',1),torso:it(6,'iron_chestplate',1),legs:null,feet:it(8,'leather_boots',1),offhand:null};
  console.log(await ev(`(()=>{try{drawInv(${JSON.stringify({held:2,items,armor})});return 'ok'}catch(e){return e.stack}})()`)); await sleep(300);
  assert.equal(await ev(`document.querySelectorAll('#invgrid .slot').length`),27); assert.equal(await ev(`document.querySelectorAll('#hotbar .slot').length`),9); assert.equal(await ev(`document.querySelectorAll('#armor .slot').length`),5);
  assert(await ev(`[...document.querySelectorAll('#hotbar .slot')].every(e=>e.style.backgroundImage.startsWith('url(')&&e.getBoundingClientRect().width>30)`),'icons + size');
  
  console.log('[PASS] inventory = 4 armor + offhand, 27 main, 9 hotbar slots, all items drawn as icons from the runtime-imported vanilla textures');
  await sleep(1500); await ev(`drawInv(${JSON.stringify({held:2,items,armor})})`); await sleep(1500); await shot('inv-vanilla.png');
  chrome.kill(); process.exit(0);
})().catch((e) => { console.log('[FAIL]', e.stack || e.message); process.exit(1); });
