'use strict';
// Real 3D world view (prismarine-viewer, three.js) per bot, bound to 127.0.0.1 only, on a free port.
// Limit of the library: it only knows block models for the versions in supportedVersions (1.21.1 and 1.21.4 of the 1.21 line).
const net = require('net'), http = require('http');
const bus = require('./bus'), logger = require('./logger');
function freePort() { return new Promise((res, rej) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); s.on('error', rej); }); }
async function attach(bot, cfg) {
  if (!cfg || !cfg.on) return;
  bot.once('spawn', async () => {
    try {
      const pv = require('prismarine-viewer');
      if (!pv.supportedVersions.includes(bot.version)) { const m = `3D view does not support ${bot.version} (supported: ${pv.supportedVersions.filter((v) => v.startsWith('1.21')).join(', ')})`; logger.log('[View] ' + m); bus.emit('status', { viewerError: m, viewerPort: null }); return; }
      const port = await freePort();
      const orig = http.Server.prototype.listen;
      http.Server.prototype.listen = function (p, cb) { http.Server.prototype.listen = orig; return orig.call(this, p, '127.0.0.1', cb); }; // never expose the world view to the network
      try { require('prismarine-viewer').mineflayer(bot, { port, firstPerson: !!cfg.firstPerson, viewDistance: 6 }); } finally { http.Server.prototype.listen = orig; }
      logger.log(`[View] 3D view on http://127.0.0.1:${port}`);
      bus.emit('status', { viewerPort: port, viewerError: null });
      const stop = () => { try { bot.viewer && bot.viewer.close(); } catch {} bus.emit('status', { viewerPort: null }); };
      bot.once('end', stop);
    } catch (e) { logger.log('[View] failed: ' + e.message); bus.emit('status', { viewerError: e.message.slice(0, 120), viewerPort: null }); }
  });
}
module.exports = { attach };
