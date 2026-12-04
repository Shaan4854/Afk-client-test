'use strict';
// MANUAL deep check (workflow_dispatch). Owner asked (4 Dec 2026): real end-to-end checks on the public servers where the offline bot got in, not just "reached login".
// Polite: ONE offline login per server, throwaway name, NO chat sent, NO captcha answers, no retries (except following a server's own "join again" kick once),
// never bypasses whitelist/anti-bot. The only action is a 1 s walk forward and back in the lobby. Real engine path (sessions -> connection.js).
const fs = require('fs'), os = require('os'), path = require('path');
process.env.AFK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'afkdeep-')); process.env.AFK_WORKER_STDERR = '1';
const db = require('../src/manager/db'), S = require('../src/manager/sessions'), { resolveMcSrv } = require('../src/srv');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LIST = (process.env.ONLY || '').split(',').map((x) => x.trim()).filter(Boolean);
const WINDOW = Number(process.env.WINDOW_MS) || 45000, GAP = Number(process.env.GAP_MS) || 8000;
const SOFT = /(join again|re-?join|\bverified\b|all set|join back|try again in a few|being checked|analy[sz]ing your connection)/i, HARD = /captcha|bot|robot|vpn|proxy/i;
const ERRRE = /TypeError|ReferenceError|RangeError|SyntaxError|Unhandled|uncaught|ERR_[A-Z_]+|Cannot read prop|is not a function|Worker exited|crashed/;
const rows = [];
(async () => {
  for (const entry of LIST) {
    const [host, portS] = entry.split(':'); const port = Number(portS) || 25565;
    const row = { server: entry, spawn: '-', stay: '-', position: '-', vitals: '-', inventory: '-', chatLines: 0, move: '-', errors: [], verdict: '', note: '' };
    console.log(`\n===== ${entry} =====`);
    const b = db.create({ host, port, username: 'Probe' + Math.floor(1000 + Math.random() * 9000), version: 'auto' });
    const s = S.get(b.id); const t0 = Date.now(); await s.start();
    let connectedAt = 0, soft = false, deadline = 40000;
    const logs = () => s.logs.map((l) => l.msg);
    while (Date.now() - t0 < deadline) {
      await sleep(1000); const L = logs();
      if (s.status && s.status.connected && !connectedAt) connectedAt = Date.now();
      if (s.status && s.status.needsHuman === 'captcha') { row.verdict = 'BLOCKED: captcha shown to a human (not answered, not tested further)'; break; }
      if (!soft && L.some((l) => /Kicked:/.test(l) && SOFT.test(l) && !HARD.test(l))) { soft = true; deadline += 25000; row.note = 'followed the server\'s own join-again kick once'; }
      if (!connectedAt && L.some((l) => /Kicked:/.test(l) && !(SOFT.test(l) && !HARD.test(l)))) break;
      if (connectedAt) break;
    }
    if (!row.verdict && !connectedAt) row.verdict = 'FAIL: never connected. ' + (logs().filter((l) => /Kicked:|Error|Disconnected/.test(l)).slice(-1)[0] || 'no kick text, silent').replace(/^\S+ \([^)]*\) /, '').slice(0, 140);
    if (connectedAt && !row.verdict) {
      const rpc = async (op, a) => { try { return await s.rpc(op, a || {}); } catch (e) { return { __err: e.message }; } };
      const limbo = !!(s.status && s.status.limbo);
      await sleep(6000);
      const pos = await rpc('position'); const vit = await rpc('vitals'); const inv = await rpc('inventory');
      const good = (o) => o && !o.__err;
      row.spawn = limbo ? 'NO (login lobby/limbo: server never sends the world)' : 'yes';
      row.position = good(pos) && Number.isFinite(pos.x) ? `ok (${pos.x},${pos.y},${pos.z})` : 'n/a ' + ((pos && pos.__err) || '');
      row.vitals = good(vit) && vit.health != null ? `ok (hp ${vit.health}, food ${vit.food})` : 'n/a ' + ((vit && vit.__err) || '');
      row.inventory = good(inv) && Array.isArray(inv.items) ? `ok (${inv.items.length} items)` : 'n/a ' + ((inv && inv.__err) || '');
      if (!limbo && good(pos) && Number.isFinite(pos.x)) {
        await rpc('control', { key: 'forward', on: true }); await sleep(1000); await rpc('control', { key: 'forward', on: false }); await sleep(600);
        const p2 = await rpc('position'); const d = good(p2) ? Math.hypot(p2.x - pos.x, p2.z - pos.z) : NaN;
        row.move = Number.isFinite(d) ? (d > 0.3 ? `ok (moved ${d.toFixed(1)} blocks)` : `no movement (${d.toFixed(2)}): server may freeze players in the lobby`) : 'n/a';
        await rpc('control', { key: 'back', on: true }); await sleep(900); await rpc('control', { key: 'back', on: false });
      } else row.move = 'skipped (no world)';
      while (Date.now() - connectedAt < WINDOW && s.status && s.status.connected) await sleep(1000);
      row.stay = s.status && s.status.connected ? `yes, connected the full ${Math.round((Date.now() - connectedAt) / 1000)} s` : `NO, dropped after ${Math.round((Date.now() - connectedAt) / 1000)} s`;
      row.chatLines = s.logs.filter((l) => l.type === 'chat').length;
      const L = logs(); const disc = L.filter((l) => /Disconnected:/.test(l)).length; if (disc > 1) row.errors.push('reconnect loop (' + disc + ' disconnects)');
      row.verdict = (/^yes/.test(row.stay) && (limbo ? true : /^ok/.test(row.position) && /^ok/.test(row.inventory))) ? (limbo ? 'PASS (limbo only: connected and stable, no world to test)' : 'PASS') : 'PARTIAL/FAIL';
    }
    const all = logs(); row.errors.push(...all.filter((l) => ERRRE.test(l) && !/\[Human\]/.test(l)).slice(0, 4).map((l) => l.slice(0, 160)));
    console.log('--- log ---'); console.log(all.join('\n').slice(0, 3000)); console.log('RESULT', entry, JSON.stringify(row));
    rows.push(row); try { s.stop(); } catch {} await sleep(GAP); try { db.remove(b.id); } catch {}
  }
  const pass = rows.filter((r) => /^PASS/.test(r.verdict)).length;
  let md = '| server | spawn | stayed | position | vitals | inventory | chat lines | walk | errors | verdict |\n|---|---|---|---|---|---|---|---|---|---|\n' + rows.map((r) => `| ${r.server} | ${r.spawn} | ${r.stay} | ${r.position} | ${r.vitals} | ${r.inventory} | ${r.chatLines} | ${r.move} | ${r.errors.join('; ') || 'none'} | ${r.verdict}${r.note ? ' (' + r.note + ')' : ''} |`).join('\n');
  md += `\n\nChecked ${rows.length}. PASS ${pass}. Not pass ${rows.length - pass}.\n`;
  console.log('\n===== TABLE =====\n' + md); fs.writeFileSync('public-deep-table.md', md); fs.writeFileSync('public-deep.json', JSON.stringify(rows, null, 1));
  await S.stopAllAndWait(); process.exit(0);
})().catch((e) => { console.log('[FAIL]', e.stack || e.message); process.exit(1); });
