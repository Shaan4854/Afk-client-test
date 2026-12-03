'use strict';
// Runtime vanilla item/block textures. Nothing from Mojang is bundled or re-hosted: the user's own device downloads the official client jar
// from Mojang's servers (or the user picks a jar / resource pack zip they already own), and only the item and block PNGs are extracted
// into the app's private data folder. They are served only to the authenticated app on this device (never as public static files).
const fs = require('fs'), path = require('path'), zlib = require('zlib'), https = require('https');
const DATA = process.env.AFK_DATA || path.join(__dirname, '..', 'data');
const DIR = path.join(DATA, 'textures');
const META = path.join(DIR, 'meta.json');
const NAME = /^[a-z0-9_]{1,64}$/;
let busy = null; // {phase, pct}

function readMeta() { try { return JSON.parse(fs.readFileSync(META, 'utf8')); } catch { return null; } }
function list(kind) { try { return fs.readdirSync(path.join(DIR, kind)).filter((f) => f.endsWith('.png')).map((f) => f.slice(0, -4)); } catch { return []; } }
function status() { const m = readMeta(); return { ready: !!(m && m.count), busy, ...(m || {}), names: m ? { item: list('item'), block: list('block') } : { item: [], block: [] } }; }
function file(kind, name) { if (!['item', 'block'].includes(kind) || !NAME.test(name)) return null; const p = path.join(DIR, kind, name + '.png'); return fs.existsSync(p) ? p : null; }
function remove() { fs.rmSync(DIR, { recursive: true, force: true }); return status(); }

// Minimal zip reader (central directory + inflateRaw). Enough for the client jar and resource packs.
function entries(buf) {
  let e = -1; for (let i = buf.length - 22; i >= Math.max(0, buf.length - 70000); i--) if (buf.readUInt32LE(i) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('not a zip/jar file');
  const n = buf.readUInt16LE(e + 10); let p = buf.readUInt32LE(e + 16); const out = [];
  for (let i = 0; i < n; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24), nl = buf.readUInt16LE(p + 28), el = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    out.push({ name: buf.toString('utf8', p + 46, p + 46 + nl), method, csize, usize, off }); p += 46 + nl + el + cl;
  }
  return out;
}
function data(buf, en) { const o = en.off; const nl = buf.readUInt16LE(o + 26), el = buf.readUInt16LE(o + 28); const s = buf.subarray(o + 30 + nl + el, o + 30 + nl + el + en.csize); return en.method === 0 ? s : zlib.inflateRawSync(s); }
function extract(buf, source, version) {
  const list0 = entries(buf).filter((e) => /^assets\/minecraft\/textures\/(item|block)\/[a-z0-9_]+\.png$/.test(e.name) && e.usize < 200000);
  if (list0.length < 50) throw new Error('no Minecraft item/block textures found in that file');
  const tmp = DIR + '.tmp'; fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(path.join(tmp, 'item'), { recursive: true }); fs.mkdirSync(path.join(tmp, 'block'), { recursive: true });
  let count = 0;
  for (const e of list0) { const m = /textures\/(item|block)\/([a-z0-9_]+)\.png$/.exec(e.name); const d = data(buf, e); if (d.readUInt32BE(0) !== 0x89504e47) continue; fs.writeFileSync(path.join(tmp, m[1], m[2] + '.png'), d); count++; }
  fs.writeFileSync(path.join(tmp, 'meta.json'), JSON.stringify({ source, version: version || '', count, at: new Date().toISOString() }));
  fs.rmSync(DIR, { recursive: true, force: true }); fs.renameSync(tmp, DIR);
  return status();
}
const get = (url, depth = 0) => new Promise((resolve, reject) => {
  if (!/^https:\/\/(piston-meta|piston-data|launchermeta|launcher)\.mojang\.com\//.test(url)) return reject(new Error('refusing non-Mojang URL'));
  https.get(url, { timeout: 30000, headers: { 'user-agent': 'afk-client-textures' } }, (res) => {
    if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && depth < 3) { res.resume(); return resolve(get(res.headers.location, depth + 1)); }
    if (res.statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + res.statusCode)); }
    const chunks = []; let n = 0; const total = Number(res.headers['content-length']) || 0;
    res.on('data', (c) => { n += c.length; if (n > 120e6) return res.destroy(new Error('too large')); chunks.push(c); if (total && busy) busy.pct = Math.round(100 * n / total); });
    res.on('end', () => resolve(Buffer.concat(chunks))); res.on('error', reject);
  }).on('error', reject).on('timeout', function () { this.destroy(new Error('timeout')); });
});
async function download(version) {
  if (busy) throw new Error('already working: ' + busy.phase);
  const want = /^\d+\.\d+(\.\d+)?$/.test(String(version || '')) ? version : '1.21.4';
  busy = { phase: 'manifest', pct: 0 };
  try {
    const man = JSON.parse((await get('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json')).toString());
    const v = man.versions.find((x) => x.id === want); if (!v) throw new Error('Mojang has no version ' + want);
    busy = { phase: 'version info', pct: 0 };
    const vj = JSON.parse((await get(v.url)).toString()); const cl = vj.downloads && vj.downloads.client; if (!cl) throw new Error('no client download listed');
    busy = { phase: 'downloading client jar (about ' + Math.round(cl.size / 1e6) + ' MB)', pct: 0 };
    const jar = await get(cl.url); busy = { phase: 'extracting', pct: 100 };
    return extract(jar, 'mojang-download', want);
  } finally { busy = null; }
}
function fromUpload(buf) { if (busy) throw new Error('already working'); return extract(buf, 'user-file', ''); }
module.exports = { status, file, remove, download, fromUpload, extract, entries };
