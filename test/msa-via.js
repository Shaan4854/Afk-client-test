'use strict';
const assert = require('assert'), os = require('os'), path = require('path'), fs = require('fs');
process.env.AFK_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'afkmv-')); process.env.AFK_DB = path.join(process.env.AFK_DATA, 't.db');
const db = require('../src/manager/db'), sessions = require('../src/manager/sessions');
const b = db.create({ name: 'M', host: '127.0.0.1', port: 25565, username: 'x@example.com', auth: 'microsoft', version: '1.21.4', via: true });
const s = sessions.get(b.id);
s.start().then(() => {
  assert.equal(s.state, 'crashed'); assert(s.logs.some((l) => /not supported yet/.test(l.msg)));
  s.stop(); console.log('[PASS] Microsoft + ViaProxy fails fast with a clear message'); process.exit(0);
}).catch((e) => { console.log('[FAIL]', e.message); process.exit(1); });
