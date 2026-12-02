'use strict';
// Entry for a bot running in a worker_thread: gives worker.js the process.send / 'message' / connected interface it expects from a forked child.
const { parentPort } = require('worker_threads');
process.connected = true;
process.send = (m, cb) => { try { parentPort.postMessage(m); } catch {} if (typeof cb === 'function') cb(); return true; };
parentPort.on('message', (m) => process.emit('message', m));
require('./worker');
