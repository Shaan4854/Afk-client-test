'use strict';
// Phase 1 entry point: multi-bot manager + dashboard API.
//   node manager.js            (listens on 127.0.0.1:3000, admin token in data/admin-token)
const db = require('./src/manager/db');
const sessions = require('./src/manager/sessions');
const { start } = require('./src/manager/server');

process.on('uncaughtException', (e) => console.error('[manager] uncaught', e));
process.on('unhandledRejection', (e) => console.error('[manager] rejection', e));

(async () => {
  const s = await start();
  console.log(`[manager] dashboard → http://${process.env.HOST || '127.0.0.1'}:${s.port}  (admin token: data/admin-token)`);
  for (const b of db.list()) if (b.autostart) sessions.get(b.id).start().catch((e) => console.error('[manager] autostart', b.id, e.message));
  sessions.startScheduler();
  let down = false;
  const bye = async () => { if (down) return; down = true; s.io.close(); await sessions.stopAllAndWait(); require('./src/manager/via').stopAll(); try { db.db.close(); } catch {} process.exit(0); };
  process.on('SIGINT', bye); process.on('SIGTERM', bye);
})();
