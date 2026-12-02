'use strict';
// Export a box of the world the bot has loaded as a Sponge .schem (version 2), which WorldEdit, Litematica and others import.
// Limits: only chunks the bot has loaded, max 100k blocks, block entities (chest contents, signs) are not exported.
const zlib = require('zlib'), nbt = require('prismarine-nbt'), { Vec3 } = require('vec3');
const MAX = 100000;
function varint(n, out) { while (n >= 0x80) { out.push((n & 0x7f) | 0x80); n >>>= 7; } out.push(n); }
function stateString(b) { let s = 'minecraft:' + b.name; try { const p = b.getProperties ? b.getProperties() : {}; const k = Object.keys(p).sort(); if (k.length) s += '[' + k.map((x) => `${x}=${p[x]}`).join(',') + ']'; } catch {} return s; }
function build(bot, a) {
  const c = ['x1', 'y1', 'z1', 'x2', 'y2', 'z2'].map((k) => Number(a[k])); if (!c.every(Number.isInteger)) throw new Error('x1,y1,z1,x2,y2,z2 must be integers');
  const [x1, y1, z1] = [Math.min(c[0], c[3]), Math.min(c[1], c[4]), Math.min(c[2], c[5])], [x2, y2, z2] = [Math.max(c[0], c[3]), Math.max(c[1], c[4]), Math.max(c[2], c[5])];
  const W = x2 - x1 + 1, H = y2 - y1 + 1, L = z2 - z1 + 1; if (W * H * L > MAX) throw new Error(`region too big (${W * H * L} blocks, max ${MAX})`);
  const palette = {}, data = []; let n = 0, unloaded = 0;
  for (let y = y1; y <= y2; y++) for (let z = z1; z <= z2; z++) for (let x = x1; x <= x2; x++) {
    const b = bot.blockAt(new Vec3(x, y, z), false); let s; if (!b) { s = 'minecraft:air'; unloaded++; } else s = stateString(b);
    if (!(s in palette)) palette[s] = n++; varint(palette[s], data);
  }
  const tag = nbt.comp({ Version: nbt.int(2), DataVersion: nbt.int(Number(bot.registry?.version?.dataVersion) || 4189), Width: nbt.short(W), Height: nbt.short(H), Length: nbt.short(L), Offset: nbt.intArray([0, 0, 0]),
    PaletteMax: nbt.int(n), Palette: nbt.comp(Object.fromEntries(Object.entries(palette).map(([k, v]) => [k, nbt.int(v)]))), BlockData: nbt.byteArray(data.map((v) => (v > 127 ? v - 256 : v))), Metadata: nbt.comp({ Name: nbt.string('afk-export') }) }, 'Schematic');
  const buf = zlib.gzipSync(nbt.writeUncompressed(tag, 'big'));
  return { buf, width: W, height: H, length: L, blocks: W * H * L, palette: n, unloadedBlocks: unloaded };
}
async function parse(buf) { const { parsed } = await nbt.parse(buf); return nbt.simplify(parsed); }
module.exports = { build, parse };
