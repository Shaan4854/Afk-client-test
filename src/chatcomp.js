'use strict';
// Turns a prismarine-chat message into a small plain object the app can draw like Minecraft does:
// { t: text, c: color (name or #rrggbb), b/i/u/s/o: bold/italic/underline/strike/obfuscated, k: click {a: action, v: value}, x: [children] }
// Style flags are only set when the node sets them; children inherit in the app (same rule as the game).
function node(m, depth) {
  if (!m || depth > 12) return null;
  const o = {};
  let t = typeof m.text === 'string' ? m.text : '';
  if (!t && (m.translate || (m.json && m.json.translate)) && typeof m.toString === 'function') {
    // translate nodes (death messages, join messages): use the library's own rendering, children are inside it
    try { t = m.toString(); } catch { t = ''; }
    if (t) { Object.assign(o, style(m)); o.t = t; return o; }
  }
  if (t) o.t = t;
  Object.assign(o, style(m));
  const kids = (m.extra || []).map((e) => node(e, depth + 1)).filter(Boolean);
  if (kids.length) o.x = kids;
  return o.t || o.x ? o : null;
}
function style(m) {
  const o = {};
  if (m.color) o.c = String(m.color);
  for (const [k, f] of [['b', 'bold'], ['i', 'italic'], ['u', 'underlined'], ['s', 'strikethrough'], ['o', 'obfuscated']]) if (m[f] !== undefined && m[f] !== null) o[k] = !!m[f];
  const ce = m.clickEvent || m.click_event;
  if (ce && typeof ce === 'object') {
    const a = ce.action, v = ce.value !== undefined ? ce.value : (ce.url || ce.command);
    if (a && v !== undefined) o.k = { a: String(a), v: String(v).slice(0, 256) };
  }
  return o;
}
function toComp(m) {
  try { const c = node(m, 0); if (!c) return undefined; const j = JSON.stringify(c); return j.length > 6000 ? undefined : c; } catch { return undefined; }
}
module.exports = { toComp };
