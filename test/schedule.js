'use strict';
const assert = require('assert'), os = require('os'), path = require('path'), fs = require('fs');
process.env.AFK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'afks-'));
process.env.AFK_DB = path.join(process.env.AFK_DATA, 't.db');
const { inWindow, validate } = require('../src/manager/schedule');
const db = require('../src/manager/db'), sessions = require('../src/manager/sessions');
const at = (h, m) => new Date(Date.UTC(2026, 11, 1, h, m)); // UTC
const day = { start: '09:00', end: '17:00', tz: 'UTC' }, night = { start: '22:00', end: '06:00', tz: 'UTC' };
assert(inWindow(day, at(9, 0)) && inWindow(day, at(16, 59)) && !inWindow(day, at(17, 0)) && !inWindow(day, at(8, 59)));
assert(inWindow(night, at(23, 0)) && inWindow(night, at(5, 59)) && !inWindow(night, at(6, 0)) && !inWindow(night, at(12, 0)));
assert(inWindow({ start: '09:00', end: '17:00', tz: 'Asia/Kolkata' }, at(4, 0))); // 09:30 IST
assert.throws(() => validate({ start: '9:00', end: '17:00' })); assert.throws(() => validate({ start: '09:00', end: '09:00' })); assert.throws(() => validate({ start: '09:00', end: '10:00', tz: 'Nope/Zone' }));
console.log('[PASS] window maths (day, overnight, timezone) and validation');
const b = db.create({ name: 's', host: '127.0.0.1', port: 1, username: 'Sch', version: '1.21.4', schedule: { start: '09:00', end: '17:00', tz: 'UTC' } });
assert.deepStrictEqual(db.get(b.id).schedule, day);
db.update(b.id, { schedule: null }); assert.equal(db.get(b.id).schedule, null);
db.update(b.id, { schedule: day });
const s = sessions.get(b.id);
sessions.schedTick(at(8, 0)); assert(!s.wantRun, 'outside window: not started');
sessions.schedTick(at(9, 1)); assert(s.wantRun, 'window opened: started');
sessions.schedTick(at(12, 0)); assert(s.wantRun);
s.stop(); sessions.schedTick(at(12, 1)); assert(!s.wantRun, 'manual stop sticks inside window');
s.wantRun = true; sessions.schedTick(at(17, 1)); assert(!s.wantRun, 'window closed: stopped');
console.log('[PASS] scheduler starts on open edge, stops on close edge, manual stop sticks');
process.exit(0);
