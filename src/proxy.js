'use strict';
// Per-bot IP proxy: SOCKS5 (optional user/pass) and HTTP CONNECT. Plain dialer, no extra deps.
// This only routes the bot's TCP connection through a proxy the owner supplies. It is not a
// VPN-block bypass and does nothing to hide the bot from a server's antibot.
const net = require('net');

function parse(url) {
  if (String(url).length > 2000) throw new Error('proxy URL too long');
  let u; try { u = new URL(String(url).trim()); } catch { throw new Error('invalid proxy URL (use socks5://user:pass@host:port or http://host:port)'); }
  const proto = u.protocol.replace(':', '');
  if (!['socks5', 'socks', 'http'].includes(proto)) throw new Error('proxy must be socks5:// or http://');
  if (!u.hostname || u.hostname.length > 253 || /[\s\x00-\x1f]/.test(u.hostname)) throw new Error('invalid proxy host');
  const port = Number(u.port || (proto === 'http' ? 8080 : 1080));
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('invalid proxy port');
  return { type: proto === 'http' ? 'http' : 'socks5', host: u.hostname, port, user: decodeURIComponent(u.username || ''), pass: decodeURIComponent(u.password || '') };
}
const mask = (p) => `${p.type}://${p.host}:${p.port}${p.user ? ' (auth)' : ''}`;

function readN(sock, n, ms = 10000) {
  return new Promise((res, rej) => {
    let buf = Buffer.alloc(0);
    const t = setTimeout(() => { cleanup(); rej(new Error('proxy handshake timeout')); }, ms);
    const onData = (d) => { buf = Buffer.concat([buf, d]); if (buf.length >= n) { cleanup(); sock.unshift(buf.subarray(n)); res(buf.subarray(0, n)); } };
    const onErr = (e) => { cleanup(); rej(e); };
    const onEnd = () => { cleanup(); rej(new Error('proxy closed the connection')); };
    function cleanup() { clearTimeout(t); sock.off('data', onData); sock.off('error', onErr); sock.off('end', onEnd); sock.pause(); }
    sock.on('data', onData); sock.on('error', onErr); sock.on('end', onEnd); sock.resume();
  });
}

async function dial(proxy, host, port) {
  const sock = await new Promise((res, rej) => { const s = net.connect(proxy.port, proxy.host); s.once('connect', () => res(s)); s.once('error', rej); s.setTimeout(15000, () => { s.destroy(new Error('proxy connect timeout')); }); });
  sock.setTimeout(0); sock.setNoDelay(true);
  try {
    if (proxy.type === 'socks5') {
      const auth = !!proxy.user;
      sock.write(Buffer.from(auth ? [5, 2, 0, 2] : [5, 1, 0]));
      const m = await readN(sock, 2);
      if (m[0] !== 5 || m[1] === 0xff) throw new Error('SOCKS5 proxy refused our auth methods');
      if (m[1] === 2) {
        const u = Buffer.from(proxy.user), p = Buffer.from(proxy.pass);
        sock.write(Buffer.concat([Buffer.from([1, u.length]), u, Buffer.from([p.length]), p]));
        const a = await readN(sock, 2); if (a[1] !== 0) throw new Error('SOCKS5 proxy login failed');
      }
      const h = Buffer.from(host);
      sock.write(Buffer.concat([Buffer.from([5, 1, 0, 3, h.length]), h, Buffer.from([port >> 8, port & 255])]));
      const r = await readN(sock, 4);
      if (r[1] !== 0) throw new Error('SOCKS5 connect failed (code ' + r[1] + ')');
      await readN(sock, r[3] === 1 ? 6 : r[3] === 4 ? 18 : (await readN(sock, 1))[0] + 2);
    } else {
      const hdr = `CONNECT ${host}:${port} HTTP/1.1\r\nHost: ${host}:${port}\r\n` + (proxy.user ? `Proxy-Authorization: Basic ${Buffer.from(proxy.user + ':' + proxy.pass).toString('base64')}\r\n` : '') + '\r\n';
      sock.write(hdr);
      let head = Buffer.alloc(0);
      while (!head.includes('\r\n\r\n')) { head = Buffer.concat([head, await readN(sock, 1)]); if (head.length > 8192) throw new Error('bad proxy response'); }
      const code = Number(/^HTTP\/1\.[01] (\d{3})/.exec(head.toString())?.[1]);
      if (code !== 200) throw new Error('HTTP proxy refused CONNECT (' + (code || 'bad response') + ')');
    }
  } catch (e) { sock.destroy(); throw e; }
  sock.resume();
  return sock;
}

// mineflayer/minecraft-protocol `connect` hook
function connectHook(proxy, host, port, onError) {
  return (client) => { dial(proxy, host, port).then((s) => { client.setSocket(s); client.emit('connect'); }).catch((e) => { onError && onError(e); client.emit('error', e); }); };
}
module.exports = { parse, mask, dial, connectHook };
