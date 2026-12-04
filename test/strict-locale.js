'use strict';
// A strict anti-bot stand-in on a local mock (1.21.4, offline): in the configuration phase it checks the client information like a locale-regex plugin would
// (language code must be lower case xx_xx, as the vanilla client sends) and blank-kicks anything else (empty NBT text, no packets sent before). Our client must get in.
// AFK_ROOT=<dir> runs the same test against another checkout (used to show the old client being kicked).
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const root = process.env.AFK_ROOT || path.join(__dirname, '..');
const mc = require(path.join(__dirname, '..', 'node_modules', 'minecraft-protocol'));
process.env.AFK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'afksl-'));
const sessions = require(root + '/src/manager/sessions'), { start } = require(root + '/src/manager/server'), { ADMIN_TOKEN } = require(root + '/src/manager/crypto');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms) => { const t = Date.now(); for (;;) { try { const v = await fn(); if (v) return v; } catch {} if (Date.now() - t > ms) return false; await sleep(250); } };
(async () => {
  const s = await start(0), base = `http://127.0.0.1:${s.port}`;
  const call = async (m, p, b) => { const r = await fetch(base + '/api' + p, { method: m, headers: { 'content-type': 'application/json', 'x-admin-token': ADMIN_TOKEN }, body: b ? JSON.stringify(b) : undefined }); let j = null; try { j = await r.json(); } catch {} return { status: r.status, body: j }; };
  const srv = mc.createServer({ 'online-mode': false, version: '1.21.4', port: 0, host: '127.0.0.1', maxPlayers: 5 });
  await new Promise((r) => srv.on('listening', r)); const port = srv.socketServer.address().port;
  const st = { joined: 0, kicked: 0, locales: [] };
  srv.on('login', (c) => { // hold finish_configuration until the client information was checked
    const w = c.write.bind(c); let held = null;
    c.write = (n, p) => { if (n === 'finish_configuration' && held === null) { held = [n, p]; return; } return w(n, p); };
    c.on('settings', (p) => { if (c.state !== 'configuration') return; st.locales.push(p.locale);
      if (!/^[a-z]{2}_[a-z]{2}$/.test(p.locale)) { st.kicked++; w('disconnect', { reason: { type: 'compound', name: '', value: { text: { type: 'string', value: ' ' } } } }); setTimeout(() => c.end(), 50); }
      else if (held) { w(...held); } });
  });
  srv.on('playerJoin', () => { st.joined++; });
  const b = (await call('POST', '/bots', { name: 'sl', host: '127.0.0.1', port, version: '1.21.4', username: 'StrictBot' })).body; await call('POST', `/bots/${b.id}/start`); const ses = sessions.get(b.id);
  await until(() => st.joined >= 1 || st.kicked >= 1, 20000); await sleep(1500);
  console.log(JSON.stringify(st));
  if (st.kicked) console.log('LOGS', JSON.stringify(ses.logs.map((l) => l.msg).filter((m) => /Trace|Kicked|Disconnected/.test(m)).map((m) => m.slice(0, 300))));
  assert.equal(st.kicked, 0, 'strict server blank-kicked the client in configuration; locale sent: ' + JSON.stringify(st.locales));
  assert(st.joined >= 1, 'client never joined: ' + JSON.stringify(ses.logs.slice(-4).map((l) => l.msg)));
  console.log('[PASS] strict locale check in configuration: client sends lower case "' + st.locales[0] + '" and is let in');
  ses.stop(); await sleep(300); process.exit(0);
})().catch((e) => { console.log('[FAIL]', e.stack.split('\n').slice(0, 3).join(' | ')); process.exit(1); });
