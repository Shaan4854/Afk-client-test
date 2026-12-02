'use strict';
// Macro sharing without any hosted service: a macro becomes a share code (base64 JSON) you can paste to a friend,
// and a library folder (community-macros/*.json, added by pull request) is listed in the dashboard. Every import is re-validated.
const fs = require('fs'), path = require('path'), macros = require('./macros');
const DIR = path.join(__dirname, '..', 'community-macros'), PREFIX = 'afkmacro1:';
function encode(macro) { const [m] = macros.validate([macro]); return PREFIX + Buffer.from(JSON.stringify({ format: 'afk-macro-v1', macro: m })).toString('base64url'); }
function decode(code) {
  code = String(code || '').trim(); if (!code.startsWith(PREFIX) || code.length > 40000) throw new Error('not a macro share code');
  let o; try { o = JSON.parse(Buffer.from(code.slice(PREFIX.length), 'base64url').toString('utf8')); } catch { throw new Error('share code is damaged'); }
  if (!o || o.format !== 'afk-macro-v1') throw new Error('unknown share format'); return macros.validate([o.macro])[0];
}
function library() {
  let files = []; try { files = fs.readdirSync(DIR).filter((f) => f.endsWith('.json')).slice(0, 200); } catch { return []; }
  return files.flatMap((f) => { try { const o = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); const [m] = macros.validate([o.macro]); return [{ id: f.replace(/\.json$/, ''), label: String(o.label || m.name).slice(0, 120), author: String(o.author || '').slice(0, 40), macro: m }]; } catch { return []; } });
}
module.exports = { encode, decode, library };
