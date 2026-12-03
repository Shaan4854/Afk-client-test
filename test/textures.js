'use strict';
// Runtime texture import: a user-supplied jar/zip is extracted into the private data dir and served only with the admin token.
// TEXTURES_LIVE=1 additionally downloads the real client jar from Mojang (needs internet) and checks real item names.
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib');
process.env.AFK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'afktex-'));
const { start } = require('../src/manager/server'), { ADMIN_TOKEN } = require('../src/manager/crypto');
const crcT = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function zip(files) {
  const loc = [], cen = []; let off = 0;
  for (const [name, data] of files) {
    const nb = Buffer.from(name), d = zlib.deflateRawSync(data), h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(8, 8); h.writeUInt32LE(crc(data), 14); h.writeUInt32LE(d.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(nb.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(8, 10); c.writeUInt32LE(crc(data), 16); c.writeUInt32LE(d.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(nb.length, 28); c.writeUInt32LE(off, 42);
    loc.push(h, nb, d); cen.push(c, nb); off += 30 + nb.length + d.length;
  }
  const cb = Buffer.concat(cen), e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(files.length, 8); e.writeUInt16LE(files.length, 10); e.writeUInt32LE(cb.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...loc, cb, e]);
}
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('fake-pixels')]);
(async () => {
  const s = await start(0), base = `http://127.0.0.1:${s.port}`;
  const H = { 'x-admin-token': ADMIN_TOKEN };
  const j = async (m, p, body, h = {}) => { const r = await fetch(base + p, { method: m, headers: { ...H, ...h }, body }); let b = null; try { b = await r.json(); } catch {} return { status: r.status, body: b }; };
  assert.equal((await j('GET', '/api/textures')).body.ready, false); console.log('[PASS] starts with no textures');
  assert.equal((await fetch(base + '/api/textures')).status, 401); console.log('[PASS] status needs the admin token');
  const bad = await j('POST', '/api/textures/upload', zip([['readme.txt', Buffer.from('x')]]), { 'content-type': 'application/octet-stream' }); assert.equal(bad.status, 400); console.log('[PASS] a zip without Minecraft textures is rejected:', bad.body.error);
  const files = [['assets/minecraft/textures/item/diamond_sword.png', PNG], ['assets/minecraft/textures/block/cobblestone.png', PNG], ['assets/minecraft/textures/block/oak_log_top.png', PNG], ['assets/minecraft/textures/entity/zombie.png', PNG], ['assets/minecraft/textures/item/../../../evil.png', PNG]];
  for (let i = 0; i < 60; i++) files.push([`assets/minecraft/textures/item/filler_${i}.png`, PNG]);
  const up = await j('POST', '/api/textures/upload', zip(files), { 'content-type': 'application/octet-stream' }); assert.equal(up.status, 200, JSON.stringify(up.body));
  assert(up.body.ready && up.body.names.item.includes('diamond_sword') && up.body.names.block.includes('cobblestone')); assert(!up.body.names.item.includes('zombie') && !up.body.names.item.includes('evil')); console.log('[PASS] uploaded pack extracted: items + blocks only, entity and traversal names skipped (' + up.body.count + ' files)');
  const f = await fetch(base + '/api/textures/file/item/diamond_sword.png', { headers: H }); assert.equal(f.status, 200); assert.equal(f.headers.get('content-type'), 'image/png'); console.log('[PASS] texture served with the token');
  assert.equal((await fetch(base + '/api/textures/file/item/diamond_sword.png')).status, 401); assert.equal((await fetch(base + '/textures/item/diamond_sword.png')).status, 404); console.log('[PASS] not served without the token, and not as a public static file');
  assert.equal((await fetch(base + '/api/textures/file/item/..%2F..%2Fmeta', { headers: H })).status, 404); console.log('[PASS] path traversal refused');
  assert.equal((await j('DELETE', '/api/textures')).body.ready, false); console.log('[PASS] remove deletes everything');
  if (process.env.TEXTURES_LIVE) { const d = await j('POST', '/api/textures/download', JSON.stringify({ version: '1.21.4' }), { 'content-type': 'application/json' }); assert.equal(d.status, 200, JSON.stringify(d.body)); assert(d.body.names.item.includes('diamond_sword') && d.body.names.block.includes('cobblestone')); console.log('[PASS] LIVE: client jar downloaded from Mojang, ' + d.body.count + ' textures extracted'); }
  process.exit(0);
})().catch((e) => { console.log('[FAIL]', e.stack || e.message); process.exit(1); });
