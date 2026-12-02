'use strict';
// Unit test: per-bot feature toggles persist in the DB and ignore junk keys.
process.env.AFK_DB = require('path').join(require('os').tmpdir(), 'tg-' + Date.now() + '.db');
const assert = require('assert');
const db = require('../src/manager/db');
const b = db.create({ name: 't', host: 'x.example', username: 'T1', version: '1.21.4' });
assert.deepStrictEqual(db.getToggles(b.id), {});
db.saveToggles(b.id, { antiAfkEnabled: false, cameraEnabled: true, loggedIn: true, evil: 1, autoEatEnabled: 'no' });
assert.deepStrictEqual(db.getToggles(b.id), { antiAfkEnabled: false, cameraEnabled: true });
console.log('[PASS] toggles persist, unknown/invalid keys dropped');
