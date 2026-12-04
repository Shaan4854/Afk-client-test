'use strict';
// Human-in-the-loop map captcha. The client NEVER reads or answers the captcha itself: it only renders
// the map the server sent into a PNG for the dashboard, parks the bot (no reconnect spam) and waits for
// a person to type the answer. Intended for the owner's own servers.
const zlib = require('zlib');

// Base map colors 0..61 (vanilla MapColor); shade multipliers by index%4.
const BASE = [[0,0,0],[127,178,56],[247,233,163],[199,199,199],[255,0,0],[160,160,255],[167,167,167],[0,124,0],[255,255,255],[164,168,184],[151,109,77],[112,112,112],[64,64,255],[143,119,72],[255,252,245],[216,127,51],[178,76,216],[102,153,216],[229,229,51],[127,204,25],[242,127,165],[76,76,76],[153,153,153],[76,127,153],[127,63,178],[51,76,178],[102,76,51],[102,127,51],[153,51,51],[25,25,25],[250,238,77],[92,219,213],[74,128,255],[0,217,58],[129,86,49],[112,2,0],[209,177,161],[159,82,36],[149,87,108],[112,108,138],[186,133,36],[103,117,53],[160,77,78],[57,41,35],[135,107,98],[87,92,92],[122,73,88],[76,62,92],[76,50,35],[76,82,42],[142,60,46],[37,22,16],[189,48,49],[148,63,97],[92,25,29],[22,126,134],[58,142,140],[86,44,62],[20,180,133],[100,100,100],[216,175,147],[127,167,150]];
const MUL = [180, 220, 255, 135];
function colorOf(i) {
  if (i < 4) return null; // transparent
  const b = BASE[i >> 2] || [128, 128, 128], m = MUL[i & 3];
  return [b[0] * m / 255 | 0, b[1] * m / 255 | 0, b[2] * m / 255 | 0];
}
const CRC = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); }
function png(w, h, rgb) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; rgb.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// Keeps 128x128 map canvases per map id and renders them (scaled) to PNG.
class MapStore {
  constructor() { this.maps = new Map(); }
  update(p) {
    if (!p || !p.data || !p.columns) return null;
    let m = this.maps.get(p.itemDamage);
    if (!m) { m = Buffer.alloc(128 * 128); this.maps.set(p.itemDamage, m); }
    const data = Buffer.from(p.data);
    for (let r = 0; r < p.rows; r++) for (let c = 0; c < p.columns; c++) { const x = p.x + c, y = p.y + r; if (x < 128 && y < 128) m[y * 128 + x] = data[r * p.columns + c]; }
    return p.itemDamage;
  }
  render(id, scale = 3) {
    const m = this.maps.get(id); if (!m) return null;
    const W = 128 * scale, rgb = Buffer.alloc(W * W * 3);
    for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
      const c = colorOf(m[(y / scale | 0) * 128 + (x / scale | 0)]) || [40, 40, 40], o = (y * W + x) * 3;
      rgb[o] = c[0]; rgb[o + 1] = c[1]; rgb[o + 2] = c[2];
    }
    return png(W, W, rgb);
  }
}
const ANSWER = /^[A-Za-z0-9]{1,16}$/;
// Player chat looks like "<name> text". Server notices like "LimboFilter >> Please, solve the captcha" contain '>' but are NOT player chat.
const isPlayerChat = (raw) => /^\s*(\[[^\]]*\]\s*)*<[^<>\s]+>/.test(raw);
const looksLikeCaptcha = (text) => /captcha|bot-?filter|displayed on the map|solve the|verification code|type the (code|text|characters)/.test(String(text).toLowerCase());
// The server accepted the human's captcha answer (chat notice). Must match real pass messages
// (LimboFilter: "Successfully passed the Bot-Filter check.") without matching the PROMPTS
// ("type the correct answer", "solve the captcha") or failures - a miss here parks the bot
// instead of rejoining after the proxy's post-captcha switch kick (CI limbofilter scenarios).
const captchaPassed = (text) => {
  const t = String(text).toLowerCase();
  return /(captcha (passed|solved|completed|accepted)|successfully (passed|completed|verified)|you (have been|are|were) verified|verification (complete|done|passed)|passed the [\w-]*\s?(check|verification|captcha|filter)|answer (is )?correct)/.test(t)
    && !/(wrong|incorrect|invalid|failed|not (correct|passed|verified)|n't (passed|verified)|try again|type|enter|solve\b)/.test(t);
};
module.exports = { MapStore, png, colorOf, ANSWER, isPlayerChat, looksLikeCaptcha, captchaPassed };
