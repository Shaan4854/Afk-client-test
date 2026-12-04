'use strict';
const assert = require('assert'); const { blankKickText } = require('../src/util');
const r = { type: 'compound', value: { text: { type: 'string', value: ' ' } } };
for (const [ph, w] of [['login', 'LOGIN'], ['configuration', 'CONFIGURATION'], ['play', 'IN GAME'], [undefined, 'state unknown']]) assert(blankKickText(r, ph).includes(w), ph);
assert(!/undefined|\[object/.test(blankKickText(r, 'play')));
console.log('[PASS] blank-reason kick text names the phase (login / configuration / play)');
