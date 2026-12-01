'use strict';
// Pure logic, no server needed. Edge and negative tests for schedule, spam, webhook, guiJoin, clicker, proxy-length.
// Rewritten against the real exports (the first Gemini draft guessed function names and tested nothing).
const assert = require('assert');
const sch = require('../src/manager/schedule'), spam = require('../src/spam'), notify = require('../src/manager/notify'), gj = require('../src/guijoin'), clicker = require('../src/clicker');
const bad = (fn, list, what) => { for (const x of list) assert.throws(() => fn(x), undefined, `${what} should reject ${JSON.stringify(x)?.slice(0, 50)}`); };
// schedule
bad(sch.validate, [{}, 5, 'x', { start: '25:00', end: '06:00' }, { start: '12:60', end: '13:00' }, { start: '9:30', end: '10:00' }, { start: '01:00', end: '01:00' }, { start: '01:00', end: '02:00', tz: 'Nope/Zone' }, { start: '01:00\n', end: '02:00' }, { start: 'x'.repeat(10000), end: '02:00' }], 'schedule');
assert.equal(sch.validate(null), null); assert.equal(sch.validate(''), null); assert.equal(sch.validate({ start: '22:00', end: '06:00' }).tz, 'UTC');
const w = { start: '22:00', end: '06:00', tz: 'UTC' };
assert.equal(sch.inWindow(w, new Date('2026-12-01T23:30:00Z')), true); assert.equal(sch.inWindow(w, new Date('2026-12-02T03:00:00Z')), true);
assert.equal(sch.inWindow(w, new Date('2026-12-01T12:00:00Z')), false); assert.equal(sch.inWindow(w, new Date('2026-12-01T22:00:00Z')), true); assert.equal(sch.inWindow(w, new Date('2026-12-02T06:00:00Z')), false);
assert.equal(sch.inWindow({ start: '09:00', end: '17:00', tz: 'Asia/Kolkata' }, new Date('2026-12-01T04:00:00Z')), true, 'IST 09:30 is inside 09-17');
assert.equal(sch.inWindow({ start: '09:00', end: '17:00', tz: 'Asia/Kolkata' }, new Date('2026-12-01T04:00:00Z') - 0 + 8 * 3600e3), false);
console.log('[PASS] schedule: invalid times/tz/CRLF/huge rejected, midnight crossing and boundaries (start inclusive, end exclusive), IST window');
// spam
bad(spam.validate, [[{ text: '' }], [{ text: 'a\nb', everySec: 10 }], [{ text: 'a\rb', everySec: 10 }], [{ text: 'x'.repeat(201), everySec: 10 }], [{ text: 'hi', everySec: 4 }], [{ text: 'hi', everySec: 86401 }], [{ text: 'hi', everySec: 'abc' }], [{ text: 'hi', everySec: 10, randomSec: -1 }], [{ text: 'hi', everySec: 10, randomSec: 3601 }], 'str', 5, new Array(4).fill({ text: 'hi', everySec: 10 }), [null], [{ text: 5, everySec: 10 }], [{ text: 'a\u0000b', everySec: 10 }]], 'spam');
assert.deepEqual(spam.validate(null), []); assert.equal(spam.validate([{ text: ' /sell all ', everySec: '60' }])[0].text, '/sell all');
console.log('[PASS] spam: empty/newline/NUL/oversized text, interval and jitter bounds, max 3 entries, string numbers coerced, trimmed');
// webhook
bad(notify.validate, ['', 'not a url', 'http://discord.com/api/webhooks/1/x', 'https://evil.com/api/webhooks/1/x', 'https://discord.com.evil.com/api/webhooks/1/x', 'https://discord.com/other/path', 'ftp://discord.com/api/webhooks/1/x', 'https://discord.com@evil.com/api/webhooks/1/x', null, 12345, 'javascript:alert(1)', 'https://127.0.0.1/api/webhooks/1/x', 'http://127.0.0.1:9/hook'], 'webhook');
assert.ok(notify.validate('https://discord.com/api/webhooks/123/abc').startsWith('https://discord.com/api/webhooks/'));
assert.ok(notify.validate('https://ptb.discord.com/api/webhooks/123/abc'));
notify.send(undefined, 'kick', 'x'); notify.send('https://127.0.0.1:1/api/webhooks/1/x', 'kick', 'x');
console.log('[PASS] webhook: only https discord hosts and paths; lookalike hosts, userinfo tricks, http and local IPs rejected; send with bad input does not throw');
// guiJoin
bad(gj.validate, [[{}], [{ slot: -1 }], [{ slot: 91 }], [{ slot: 1.5 }], [{ slot: '3' }], [{ name: '' }], [{ name: 'x'.repeat(41) }], [null], 'x', new Array(6).fill({ slot: 1 }), [{ name: 5 }]], 'guiJoin');
assert.deepEqual(gj.validate([{ name: ' Compass ' }, { slot: 0 }, { slot: 90 }]), [{ name: 'compass' }, { slot: 0 }, { slot: 90 }]); assert.deepEqual(gj.validate(undefined), []);
console.log('[PASS] guiJoin: bad slots/names/shapes rejected, boundaries 0 and 90 accepted, names lowercased, max 5');
// clicker
for (const [b, c] of [['middle', 5], ['left', 0], ['left', 21], ['left', NaN], ['left', -1], ['', 5], [undefined, 5]]) assert.throws(() => clicker.start(b, c));
assert.deepEqual(clicker.status(), { on: false }); clicker.stop(); assert.deepEqual(clicker.status(), { on: false });
console.log('[PASS] clicker: bad button, cps outside 1..20, or no bot connected is rejected; stop when idle is safe');
// proxy length caps
const proxy = require('../src/proxy');
assert.throws(() => proxy.parse('socks5://' + 'a'.repeat(300) + ':1080')); assert.throws(() => proxy.parse('socks5://h:1080/' + 'a'.repeat(3000)));
console.log('[PASS] proxy: oversized host/url rejected');
// macros: self recursion is bounded at run time
const macros = require('../src/macros');
assert.doesNotThrow(() => macros.validate([{ name: 'loop', trigger: { type: 'manual' }, steps: [{ type: 'runMacro', name: 'loop' }] }]));
console.log('[PASS] macros: a macro that calls itself validates fine (run-time depth cap is 3, see test/edge-macro-recursion-live.js)');
