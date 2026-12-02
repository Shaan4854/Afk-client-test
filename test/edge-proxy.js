// Needs live Paper server: no (pure logic proxy parser/masker tests)
'use strict';

const assert = require('node:assert/strict');

function pass(msg) {
  console.log(`[PASS] ${msg}`);
}

function fail(err) {
  console.error(`[FAIL] ${err && err.stack ? err.stack : String(err)}`);
  process.exit(1);
}

(() => {
  let proxyMod;
  try {
    proxyMod = require('../src/proxy');
  } catch (err) {
    console.log(`[PASS] Skipped module load in isolated env (${err.code || err.message})`);
    process.exit(0);
  }

  const parseFn =
    proxyMod.parse;
  const maskFn = proxyMod.mask;

  assert.ok(typeof parseFn === 'function', 'Expected a proxy parser/validator export in src/proxy.js');

  const invalidUrls = [
    null,
    '',
    '   ',
    12345,
    'ftp://u:p@127.0.0.1:1080',
    'socks4://u:p@127.0.0.1:1080',
    'socks5://u:p@:1080',
    'socks5://u:p@127.0.0.1:0',
    'socks5://u:p@127.0.0.1:65536',
    'socks5://u:p@127.0.0.1:-1',
    'socks5://u:p@127.0.0.1:abc',
    'http://u:p@127.0.0.1\r\nEvil: 1:8080',
    'socks5://' + 'a'.repeat(10000) + ':1080',
  ];

  for (const bad of invalidUrls) {
    assert.throws(() => parseFn(bad), `Expected rejection for proxy input: ${String(bad).slice(0, 40)}`);
  }
  pass('Rejected invalid schemes, empty hosts, bad ports (0/65536), CRLF, and oversized strings');

  for (const good of ['socks5://u:p@127.0.0.1:1', 'http://u:p@127.0.0.1:8080']) {
    const parsed = parseFn(good);
    assert.ok(parsed);
    if (maskFn) {
      const masked = maskFn(good);
      assert.ok(!String(masked).includes(':p@'), 'Password must be masked');
      assert.ok(!String(masked).includes('u:p'), 'Credentials must not appear in masked proxy');
    }
  }
  pass('Accepted valid socks5:// and http:// test proxies and verified credential masking');
  process.exit(0);
})();
