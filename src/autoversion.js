'use strict';
// "auto" version: ping the server, read its protocol number, pick the newest 1.21+ version our protocol library speaks that fits.
// Servers behind ViaVersion proxies echo the client's protocol (we ping as the newest we support), so they get the newest version.
// Servers on a protocol newer than ours (26.x) get the newest we have; they may refuse us, that is a server-side decision.
const mcProtocol = require('minecraft-protocol'), mcData = require('minecraft-data');
const { resolveMcSrv } = require('./srv');
let table = null;
function versions() {
  if (table) return table;
  table = [];
  for (const v of mcProtocol.supportedVersions) { const m = /^1\.(\d+)/.exec(v); if (!m || Number(m[1]) < 21) continue; try { const d = mcData(v); if (d && d.version) table.push({ v, p: d.version.version }); } catch {} }
  return table;
}
function pick(protocol) {
  const t = versions(); if (!t.length) return null;
  const max = t[t.length - 1];
  if (protocol >= max.p) return max.v;
  const exact = t.filter((x) => x.p === protocol); if (exact.length) return exact[exact.length - 1].v;
  const below = t.filter((x) => x.p < protocol); return below.length ? below[below.length - 1].v : null;
}
async function autoVersion(host, port, log = () => {}) {
  // Ping with the typed host in the handshake (proxies route on it); the SRV record only picks the socket, as in connection.js.
  let target = null;
  if (port === 25565) { try { const r = await resolveMcSrv(host); if (r.length) target = r[0]; } catch {} }
  try {
    const info = await mcProtocol.ping({ host, port, closeTimeout: 6000, ...(target ? { connect: require('./srv').connectVia(target.name, target.port) } : {}) });
    const proto = info && info.version && info.version.protocol;
    const v = Number.isInteger(proto) ? pick(proto) : null;
    if (v) { log(`[Version] auto: server protocol ${proto} (${String(info.version.name).slice(0, 40)}) -> using ${v}`); return v; }
    log('[Version] auto: ping gave no usable protocol, using 1.21.4');
  } catch (e) { log(`[Version] auto: ping failed (${e.message}), using 1.21.4`); }
  return '1.21.4';
}
module.exports = { autoVersion, pick };
