'use strict';
// Entry point inside the Android app (nodejs-mobile, Node 18). The Kotlin side passes: dataDir, token.
const path = require('path');
const dataDir = process.argv[2] || path.join(__dirname, 'data');
process.env.AFK_DATA = dataDir; process.env.AFK_DB = path.join(dataDir, 'bots.db');
if (process.argv[3]) process.env.AFK_ADMIN_TOKEN = process.argv[3];
process.env.AFK_THREADS = '1'; process.env.AFK_SQLJS = '1'; process.env.HOST = '127.0.0.1'; process.env.PORT = process.env.PORT || '3000';
require('fs').mkdirSync(dataDir, { recursive: true });
require('sql.js/dist/sql-wasm.js')({ locateFile: (f) => path.join(path.dirname(require.resolve('sql.js/dist/sql-wasm.js')), f) })
  .then((SQL) => { global.__SQLJS = SQL; require('./manager.js'); })
  .catch((e) => { console.error('android-main failed', e); process.exit(1); });
