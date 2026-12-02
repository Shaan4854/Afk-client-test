'use strict';
// Logic test with a fake bot (no stock server has a join menu): clicks the right slot per step, ignores extra windows.
const assert = require('assert'), EventEmitter = require('events');
const g = require('../src/guijoin');
assert.throws(() => g.validate([{ name: '' }]), /needs/); assert.throws(() => g.validate(new Array(6).fill({ slot: 1 })), /at most 5/); assert.throws(() => g.validate('x'), /list/);
assert.deepEqual(g.validate([{ name: ' Compass ' }, { slot: 13 }]), [{ name: 'compass' }, { slot: 13 }]);
const bot = new EventEmitter(); const clicks = []; bot.clickWindow = async (s) => clicks.push(s);
g.attach(bot, g.validate([{ name: 'survival' }, { slot: 4 }]), 5);
const mk = (items) => ({ title: 'Menu', containerItems: () => items });
bot.emit('windowOpen', mk([{ slot: 10, name: 'stone', displayName: 'Creative' }, { slot: 12, name: 'grass_block', displayName: 'Survival Server' }]));
setTimeout(() => { bot.emit('windowOpen', mk([])); bot.emit('windowOpen', mk([])); }, 50);
setTimeout(() => { assert.deepEqual(clicks, [12, 4]); console.log('[PASS] GUI join: clicked item by name, then by slot, ignored later windows (logic test with a fake bot; no live menu plugin on the test server)'); process.exit(0); }, 200);
