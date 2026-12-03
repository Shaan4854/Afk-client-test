'use strict';
// SRV lookup for _minecraft._tcp.<host>. The system resolver (c-ares) does not work inside Node on Android,
// so when it fails we ask DNS-over-HTTPS (dns.google, then cloudflare-dns.com). Returns [{name,port,priority,weight}] or [].
const dns = require('dns'), https = require('https');
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rj) => setTimeout(() => rj(new Error('timeout')), ms))]);
function parseDoh(json) {
  const out = [];
  for (const a of (json && json.Answer) || []) {
    if (a.type !== 33 || typeof a.data !== 'string') continue;
    const m = a.data.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(\S+?)\.?$/);
    if (m) out.push({ priority: +m[1], weight: +m[2], port: +m[3], name: m[4] });
  }
  return out;
}
const doh = (url) => new Promise((resolve, reject) => {
  const req = https.get(url, { headers: { accept: 'application/dns-json' }, timeout: 4000 }, (res) => {
    let b = ''; res.on('data', (d) => { b += d; if (b.length > 65536) req.destroy(); }); res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } });
  }); req.on('error', reject); req.on('timeout', () => req.destroy(new Error('timeout')));
});
async function resolveMcSrv(host) {
  const name = '_minecraft._tcp.' + host;
  let recs = [];
  try { recs = await withTimeout(dns.promises.resolveSrv(name), 4000); return sort(recs); }
  catch (e) { if (e && (e.code === 'ENODATA' || e.code === 'ENOTFOUND') ) { /* maybe real "no record"; confirm over DoH below */ } }
  for (const base of ['https://dns.google/resolve?type=SRV&name=', 'https://cloudflare-dns.com/dns-query?type=SRV&name=']) {
    try { recs = parseDoh(await doh(base + encodeURIComponent(name))); return sort(recs); } catch { /* next resolver */ }
  }
  return [];
}
const sort = (r) => (r || []).slice().sort((a, b) => a.priority - b.priority || b.weight - a.weight);
const connectVia = (host, port) => (client) => { client.setSocket(require('net').connect(port, host)); };
module.exports = { resolveMcSrv, parseDoh, connectVia };
