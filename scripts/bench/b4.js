'use strict';
// B4: 1 bot, anti-AFK on. The Node anti-AFK is randomized (every 25-45 s: jump, sneak, short step forward or look), so one 4-second pair of reads would be a coin flip.
// We read Pos and Rotation from the Paper console every 3 s for 150 s and report the largest horizontal move, vertical move and look change.
process.env.AFK_ANTIAFK_FAST = '1'; // bench only: 3-5 s anti-AFK cycle instead of 25-45 s, so 150 s sees many actions
const c = require('./common'), fs = require('fs');
const read = async (what) => { c.cons(`data get entity B4n ${what}`); await c.sleep(1200); const t = c.log().replace(/\x1b\[[0-9;]*m/g, ''); const want = what === 'Pos' ? 3 : 2; const re = /B4n has the following entity data: \[([^\]]+)\]/g; let m, last = null; while ((m = re.exec(t))) { const v = m[1].split(',').map((x) => parseFloat(x)); if (v.length === want && v.every((x) => !isNaN(x))) last = v; } return last; };
(async () => {
  const call = await c.api(); const id = await c.addBot(call, 'B4n', { antiAfkEnabled: true });
  await call('POST', `/bots/${id}/toggle`, { key: 'antiAfkEnabled', value: true });
  for (let i = 0; i < 60 && c.joinedCount('B4n') < 1; i++) await c.sleep(1000);
  await call('POST', `/bots/${id}/toggle`, { key: 'antiAfkEnabled', value: true }); await c.sleep(4000); const p0 = await read('Pos'), r0 = await read('Rotation'); if (!p0) { console.log(JSON.stringify({ test: 'B4', ok: false, why: 'no position' })); process.exit(1); }
  let maxH = 0, maxV = 0, maxLook = 0; const t0 = Date.now();
  while (Date.now() - t0 < 150000) { const p = await read('Pos'), r = await read('Rotation'); if (p) { maxH = Math.max(maxH, Math.abs(p[0] - p0[0]) + Math.abs(p[2] - p0[2])); maxV = Math.max(maxV, Math.abs(p[1] - p0[1])); } if (r && r0) maxLook = Math.max(maxLook, Math.abs(r[0] - r0[0]) + Math.abs(r[1] - r0[1])); await c.sleep(1800); }
  const res = { test: 'B4', pos0: p0, rot0: r0, interval_s: '3-5 (bench override, default 25-45)', secs: 150, max_horizontal_blocks: +maxH.toFixed(2), max_vertical_blocks: +maxV.toFixed(2), max_look_change_deg: +maxLook.toFixed(1), ok: maxH > 0.1 || maxV > 0.1 || maxLook > 1 };
  console.log(JSON.stringify(res)); fs.mkdirSync('bench-out', { recursive: true }); fs.writeFileSync('bench-out/b4.json', JSON.stringify(res)); process.exit(res.ok ? 0 : 1);
})();
