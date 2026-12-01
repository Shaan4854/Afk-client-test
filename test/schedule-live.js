'use strict';
// Needs server on 127.0.0.1:25565. Bot with a window containing "now" is started by the scheduler and joins.
const os = require('os'), path = require('path'), fs = require('fs');
process.env.AFK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'afksl-')); process.env.AFK_DB = path.join(process.env.AFK_DATA, 't.db');
const db = require('../src/manager/db'), sessions = require('../src/manager/sessions');
const h = new Date().getUTCHours(), p = (n) => String((n + 24) % 24).padStart(2, '0');
const b = db.create({ name: 'L', host: '127.0.0.1', port: 25565, username: 'AfkSched', version: process.env.MC_VERSION || '1.21.4', schedule: { start: p(h - 1) + ':00', end: p(h + 1) + ':00', tz: 'UTC' } });
sessions.startScheduler(1000);
const s = sessions.get(b.id);
(async () => { for (let i = 0; i < 60; i++) { await new Promise((r) => setTimeout(r, 500)); if (s.state === 'running') { console.log('[PASS] scheduler auto-started bot and it joined'); s.stop(); setTimeout(() => process.exit(0), 800); return; } } console.log('[FAIL] state', s.state); process.exit(1); })();
