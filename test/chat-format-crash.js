// Regression: an unmappable chat type (seen with the /say command on 1.21.4 in the Android emulator) used to throw out of a mineflayer
// packet handler and crash the worker. With src/chatfix.js it becomes a plain text message.
const assert = require('assert');
const registry = require('prismarine-registry')('1.21.4');
const Stock = require('prismarine-chat')(registry);
let threw = false; try { Stock.fromNetwork({ chatType: { weird: 1 } }, { sender: { text: 'Bob' }, content: { text: 'hi' } }); } catch (e) { threw = true; }
assert(threw, 'precondition: the stock library throws on this input');
require('../src/chatfix');
const CM = require('prismarine-chat')(registry);
const m = CM.fromNetwork({ chatType: { weird: 1 } }, { sender: { text: 'Bob' }, content: { text: 'hi there' } });
assert(/Bob/.test(m.toString()) && /hi there/.test(m.toString()), 'fallback text keeps sender and content: ' + m.toString());
const m2 = CM.fromNetwork({ chatType: { weird: 1 } }, {}); assert.strictEqual(typeof m2.toString(), 'string');
console.log('[PASS] unknown chat type no longer throws; shown as plain text: ' + m.toString());
