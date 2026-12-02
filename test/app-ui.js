'use strict';
// Needs plain offline Paper on 127.0.0.1:25565. Controller-app surface: /app.html is served and
// the ops its tabs call (players, vitals, hotbar, useItem, follow) answer through the API.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
process.env.AFK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'afkapp-'));
const sessions = require('../src/manager/sessions'), { start } = require('../src/manager/server'), { ADMIN_TOKEN } = require('../src/manager/crypto');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const s = await start(0), base = `http://127.0.0.1:${s.port}`;
  const call = async (m, p, b) => { const r = await fetch(base + '/api' + p, { method: m, headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, body: await r.json() }; };

  const pres = await fetch(base + '/app.html');
  const page = { status: pres.status, body: await pres.text() };
  assert.equal(page.status, 200);
  for (const needle of ['data-t="console"', 'data-t="inv"', 'data-t="map"', 'data-k="forward"', 'id="clickb"', 'id="players"', 'id="wingrid"']) assert(page.body.includes(needle), 'app.html missing ' + needle);
  console.log('[PASS] /app.html served with console, inventory and map tabs plus the control bar');

  const tj = await fetch(base + '/themes/index.json'); assert.equal(tj.status, 200);
  const themes = await tj.json(); assert(Array.isArray(themes) && themes.length >= 1 && themes[0].id && themes[0].name);
  const tc = await fetch(base + '/themes/' + themes[0].id + '.css'); assert.equal(tc.status, 200); assert((await tc.text()).includes('--bg'));
  assert(page.body.includes('id="themesel"') && page.body.includes("afk-theme"), 'theme picker missing from app.html');
  console.log('[PASS] theme architecture: index.json lists ' + themes.length + ' theme(s), the css serves, picker + persisted choice wired');

  const bot = (await call('POST', '/bots', { name: 'AppUI', host: '127.0.0.1', port: 25565, username: 'AppB' + (Date.now() % 1000), version: process.env.MC_VERSION || '1.21.4' })).body;
  await call('POST', `/bots/${bot.id}/start`); const ses = sessions.get(bot.id);
  for (let i = 0; i < 40 && !ses.status.connected; i++) await sleep(500); assert(ses.status.connected); await sleep(3500);

  const v = (await call('POST', `/bots/${bot.id}/inv/vitals`)).body;
  assert.equal(typeof v.health, 'number'); assert.equal(typeof v.food, 'number'); assert(v.pos && Number.isInteger(v.pos.x)); assert.equal(typeof v.dimension, 'string');
  console.log(`[PASS] vitals: health ${v.health}, food ${v.food}, at ${v.pos.x},${v.pos.y},${v.pos.z} (${v.dimension})`);

  const pl = (await call('POST', `/bots/${bot.id}/inv/players`)).body;
  assert(Array.isArray(pl.players)); assert(!pl.players.find((p) => p.name === ses.status.username), 'players op must exclude the bot itself');
  console.log('[PASS] players list answers and excludes the bot (' + pl.players.length + ' others online)');

  const hb = (await call('POST', `/bots/${bot.id}/inv/hotbar`, { slot: 3 })).body;
  assert.equal(hb.held, 3);
  assert.equal((await call('POST', `/bots/${bot.id}/inv/hotbar`, { slot: 9 })).status, 400);
  console.log('[PASS] hotbar op switches the held slot and rejects slot 9');

  assert.equal((await call('POST', `/bots/${bot.id}/inv/useItem`)).body.ok, true);
  console.log('[PASS] useItem activates the held item without an error');

  const fl = await call('POST', `/bots/${bot.id}/inv/follow`, { name: 'NobodyOnline42' });
  assert.equal(fl.status, 400); assert(/not within view distance/.test(fl.body.error));
  assert.equal((await call('POST', `/bots/${bot.id}/inv/follow`, { stop: true })).status, 200);
  console.log('[PASS] follow reports an absent player and stops cleanly');

  assert.equal((await call('POST', `/bots/${bot.id}/inv/nope`)).status, 400);
  console.log('[PASS] unknown ops are still rejected');

  await call('POST', `/bots/${bot.id}/stop`); process.exit(0);
})().catch((e) => { console.log('[FAIL]', e.message); process.exit(1); });
