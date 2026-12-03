'use strict';
// MANUAL probe (workflow_dispatch). Owner (Shaan) asked, 3 Dec 2026 11:06 PM IST, to test the Node engine against a list of public servers in random order.
// Polite by design: one ping + ONE offline login per server, random throwaway name, ~25 s, NO chat, NO captcha answers, NO retries,
// never bypasses whitelists/anti-bot. Spaced out. Uses the real engine path (src/manager/sessions -> src/connection.js), same as the app.
const fs = require('fs'), os = require('os'), path = require('path');
process.env.AFK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'afkpub-'));
const db = require('../src/manager/db'), S = require('../src/manager/sessions'), { resolveMcSrv } = require('../src/srv');
const mc = require('minecraft-protocol');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LIST = fs.readFileSync(path.join(__dirname, 'public-servers.txt'), 'utf8').split('\n').map((s) => s.trim()).filter(Boolean);
let seed = Number(process.env.SEED) || (Date.now() % 100000); const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
const ONLY = (process.env.ONLY || '').split(',').map((x) => x.trim()).filter(Boolean);
const order = LIST.filter((h) => !ONLY.length || ONLY.includes(h)).map((h) => [rnd(), h]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
const LIMIT = Number(process.env.LIMIT) || order.length; const STAY = Number(process.env.STAY_MS) || 25000; const GAP = Number(process.env.GAP_MS) || 6000;
console.log('seed', seed, 'order', order.slice(0, LIMIT).join(', '));
const plain = (m) => String(m && m.text !== undefined ? (m.text + (m.extra || []).map(plain).join('')) : (typeof m === 'string' ? m : JSON.stringify(m || ''))).replace(/§./g, '').slice(0, 120);
const rows = [];
(async () => {
  for (const entry of order.slice(0, LIMIT)) {
    const [host, portS] = entry.split(':'); const port = Number(portS) || 25565;
    const row = { server: entry, resolved: '', version: '', online: '', result: '', detail: '', captcha: '', auth: '' };
    console.log(`\n===== ${entry} =====`);
    let target = { host, port };
    if (!portS) { try { const r = await resolveMcSrv(host); if (r.length) { target = { host: r[0].name, port: r[0].port }; row.resolved = `SRV ${r[0].name}:${r[0].port}`; } } catch (e) { row.resolved = 'SRV err ' + e.message.slice(0, 40); } }
    if (!row.resolved) row.resolved = `${target.host}:${target.port}`;
    let pingOk = false;
    try {
      const p = await mc.ping({ host: target.host, port: target.port, closeTimeout: 8000 });
      pingOk = true; row.version = `${p.version && p.version.name} (p${p.version && p.version.protocol})`; row.online = p.players ? `${p.players.online}/${p.players.max}` : '';
      console.log('PING', JSON.stringify({ v: row.version, players: row.online, motd: plain(p.description) }));
    } catch (e) { row.detail = 'ping: ' + e.message.slice(0, 60); console.log('PING FAIL', e.message); }
    if (!pingOk) { row.result = /ENOTFOUND|EAI_AGAIN/.test(row.detail) ? 'NO DNS (host does not resolve)' : /ECONNREFUSED/.test(row.detail) ? 'DOWN (connection refused)' : 'NO PING (' + row.detail.replace('ping: ', '') + ')'; rows.push(row); await sleep(1500); continue; }
    const b = db.create({ host, port, username: 'Probe' + Math.floor(1000 + Math.random() * 9000), version: 'auto' });
    const s = S.get(b.id); const t0 = Date.now(); await s.start();
    let joinedAt = 0, ended = null;
    const SOFT = /(join again|re-?join|\bverified\b|all set|join back|try again in a few|being checked|analy[sz]ing your connection)/i, HARD = /captcha|bot|robot|vpn|proxy/i; let deadline = STAY + 15000, softSeen = false;
    while (Date.now() - t0 < deadline) {
      await sleep(1000);
      const logs = s.logs.map((l) => l.msg);
      if (s.status && s.status.connected && !joinedAt) joinedAt = Date.now();
      if (s.status && s.status.needsHuman === 'captcha' && !row.captcha) { await sleep(2500); const c = (s.status.captcha || {}); row.captcha = 'DETECTED' + (c.png ? ' (map image ' + Buffer.from(c.png, 'base64').length + ' B)' : ' (text only)'); if (c.png) { fs.mkdirSync('captcha-out', { recursive: true }); fs.writeFileSync('captcha-out/' + host + '.png', Buffer.from(c.png, 'base64')); } }
      const soft = logs.some((l) => /Kicked:/.test(l) && SOFT.test(l) && !HARD.test(l)); if (soft && !softSeen) { softSeen = true; deadline += 25000; row.rejoin = 'server asked to join again'; }
      if (!ended) ended = logs.find((l) => /Kicked:|\[!\] Error/.test(l) && !(soft && /Kicked:/.test(l) && SOFT.test(l) && !HARD.test(l))) || (soft ? null : logs.find((l) => /Disconnected:/.test(l))) || null;
      if (ended) { await sleep(1500); break; }
      if (joinedAt && Date.now() - joinedAt > STAY) break;
    }
    const logs = s.logs.map((l) => l.msg); const text = logs.join('\n');
    if (!row.captcha && /\[Human\]/.test(text)) row.captcha = 'DETECTED (log)';
    row.auth = /online[- ]mode|premium|authenticat|verify (your )?username|Failed to verify|session|microsoft|mojang account|not logged into your Minecraft/i.test(text) ? 'online-mode/auth required' : '';
    const wl = /whitelist|not whitelisted|ban(ned)?/i.test(text) ? 'whitelist/ban text' : '';
    if (joinedAt && !ended) row.result = (s.status && s.status.limbo ? 'JOINED (login lobby/limbo, no spawn) and stayed ' : 'JOINED and stayed ') + Math.round((Date.now() - joinedAt) / 1000) + 's';
    else if (joinedAt && ended) row.result = 'JOINED then ended after ' + Math.round((Date.now() - joinedAt) / 1000) + 's';
    else if (row.captcha) row.result = 'CAPTCHA/LIMBO (not answered)';
    else if (ended) row.result = 'NOT JOINED';
    else row.result = 'SILENT (no join/kick in ' + Math.round((Date.now() - t0) / 1000) + 's)';
    row.detail = [ended ? ended.replace(/^\S+ \([^)]*\) /, '').slice(0, 110) : '', wl].filter(Boolean).join(' | ');
    console.log('--- log ---'); console.log(text.slice(0, 2500)); console.log('RESULT', entry, '=>', row.result, row.captcha, row.auth, row.detail);
    rows.push(row);
    try { s.stop(); } catch {} await sleep(GAP);
    try { db.remove(b.id); } catch {}
  }
  const n = rows.length, ok = rows.filter((r) => /^JOINED/.test(r.result)).length, cap = rows.filter((r) => r.captcha).length, up = rows.filter((r) => !/^(NO DNS|DOWN|NO PING)/.test(r.result)).length;
  let md = '| server | resolved | version/players | result | captcha/limbo | auth | detail |\n|---|---|---|---|---|---|---|\n' + rows.map((r) => `| ${r.server} | ${r.resolved} | ${r.version} ${r.online} | ${r.result} | ${r.captcha} | ${r.auth} | ${r.detail.replace(/\|/g, '/')} |`).join('\n');
  md += `\n\nTried ${n}. Reachable (ping answered): ${up}. Joined: ${ok}. Captcha/limbo detected: ${cap}.\nJoin rate of all tried: ${Math.round(100 * ok / n)}%. Join rate of reachable servers: ${up ? Math.round(100 * ok / up) : 0}%. Reached a verdict I can act on (joined, captcha shown, or clear kick) among reachable: ${up ? Math.round(100 * rows.filter((r) => /^(JOINED|CAPTCHA|NOT JOINED)/.test(r.result)).length / up) : 0}%.\n`;
  console.log('\n===== TABLE =====\n' + md); fs.writeFileSync('public-servers-table.md', md); fs.writeFileSync('public-servers.json', JSON.stringify(rows, null, 1));
  await S.stopAllAndWait(); process.exit(0);
})().catch((e) => { console.log('[FAIL]', e.stack || e.message); process.exit(1); });
