'use strict';
// Starts a local SOCKS5 (with auth) and HTTP CONNECT proxy, checks the dialer reaches a local echo server through each.
const assert = require('assert'), net = require('net');
const { parse, dial, mask } = require('../src/proxy');
const echo = net.createServer((s) => s.on('data', (d) => s.write(d))).listen(0, '127.0.0.1');
const seen = [];
const socks = net.createServer((c) => {
  c.once('data', (d) => { c.write(Buffer.from([5, 2])); c.once('data', (a) => { const ul = a[1], user = a.subarray(2, 2 + ul).toString(); const pass = a.subarray(3 + ul).toString(); seen.push('socks:' + user + ':' + pass); c.write(Buffer.from([1, user === 'u' && pass === 'p' ? 0 : 1]));
    c.once('data', (r) => { const hl = r[4], host = r.subarray(5, 5 + hl).toString(), port = r.readUInt16BE(5 + hl); const up = net.connect(port, '127.0.0.1', () => { c.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0])); c.pipe(up); up.pipe(c); }); seen.push('socks->' + host); }); }); });
}).listen(0, '127.0.0.1');
const http = net.createServer((c) => c.once('data', (d) => { const m = /^CONNECT ([^:]+):(\d+)/.exec(d.toString()); seen.push('http->' + m[1] + (d.toString().includes('Proxy-Authorization') ? ' auth' : '')); const up = net.connect(+m[2], '127.0.0.1', () => { c.write('HTTP/1.1 200 Connection established\r\n\r\n'); c.pipe(up); up.pipe(c); }); })).listen(0, '127.0.0.1');
const roundtrip = (s) => new Promise((r) => { s.once('data', (d) => r(d.toString())); s.write('ping'); });
(async () => {
  await new Promise((r) => setTimeout(r, 200));
  const ep = echo.address().port;
  for (const bad of ['', 'ftp://x:1', 'nonsense', 'socks5://:80']) assert.throws(() => parse(bad), /proxy|invalid/i, 'accepted ' + bad);
  const s1 = await dial(parse(`socks5://u:p@127.0.0.1:${socks.address().port}`), 'echo.test', ep);
  assert.equal(await roundtrip(s1), 'ping'); s1.destroy();
  await assert.rejects(dial(parse(`socks5://u:bad@127.0.0.1:${socks.address().port}`), 'echo.test', ep), /login failed/);
  const s2 = await dial(parse(`http://a:b@127.0.0.1:${http.address().port}`), 'echo.test', ep);
  assert.equal(await roundtrip(s2), 'ping'); s2.destroy();
  assert(seen.includes('socks->echo.test') && seen.includes('http->echo.test auth'), JSON.stringify(seen));
  assert(!/p@ss|:p@/.test(mask(parse('socks5://u:p@h:1'))), 'mask leaks password');
  console.log('[PASS] SOCKS5 (auth ok/bad) and HTTP CONNECT proxies route traffic; bad URLs rejected; mask hides password');
  process.exit(0);
})().catch((e) => { console.log('[FAIL]', e.message); process.exit(1); });
