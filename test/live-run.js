'use strict';
// Runs one bot via the manager session against MC_HOST:MC_PORT for RUN_SECS and prints its log.
process.env.AFK_DATA = require('fs').mkdtempSync('/tmp/afkl-');
const db = require('../src/manager/db'), S = require('../src/manager/sessions');
const b = db.create({ host: process.env.MC_HOST || '127.0.0.1', port: +process.env.MC_PORT || 25565, username: process.env.BOT_NAME || 'AfkFlag', version: process.env.MC_VERSION || '1.21.8', password: process.env.BOT_PASS || '' });
const s = S.get(b.id);
s.on('log', (l) => l.forEach((e) => console.log(e.msg.slice(0, 200))));
s.start();
if (process.env.BOT_CMDS) for (const [i, c] of process.env.BOT_CMDS.split('|').entries()) setTimeout(() => { try { s.command(c); } catch {} }, 15000 + i * 5000);
setTimeout(async () => { await S.stopAllAndWait(); process.exit(0); }, (+process.env.RUN_SECS || 40) * 1000);
