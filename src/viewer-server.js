'use strict';
// Our own version of prismarine-viewer's mineflayer server (same protocol, same web page) so the 3D view can also fly a free camera.
// Differences: binds to 127.0.0.1 only, exposes draw primitives, and has bot.viewer.freecam.
// Limit: the camera can only see chunks the bot's own connection has loaded (the server never sends more).
const EventEmitter = require('events'), fs = require('fs'), path = require('path');
const { WorldView } = require('prismarine-viewer/viewer'), { setupRoutes } = require('prismarine-viewer/lib/common');
module.exports = (bot, { viewDistance = 6, firstPerson = false, port }) => {
  const express = require('express'), app = express(), http = require('http').createServer(app), io = require('socket.io')(http, { path: '/socket.io' });
  // Same page as prismarine-viewer, plus a small FPS counter (top-left) measured with requestAnimationFrame in the browser.
  const fpsHtml = fs.readFileSync(path.join(path.dirname(require.resolve('prismarine-viewer/package.json')), 'public/index.html'), 'utf8').replace('</body>',
    '<div id="afk-fps" style="position:fixed;top:6px;left:6px;padding:2px 8px;background:rgba(0,0,0,.6);color:#7f7;font:13px monospace;z-index:9;pointer-events:none">FPS --</div>' +
    '<script>(function(){var n=0,t=performance.now(),el=document.getElementById("afk-fps");function f(now){n++;if(now-t>=500){el.textContent="FPS "+Math.round(n*1000/(now-t));n=0;t=now}requestAnimationFrame(f)}requestAnimationFrame(f)})()</script></body>');
  app.get(['/', '/index.html'], (req, res) => res.type('html').send(fpsHtml));
  setupRoutes(app, '');
  const sockets = [], primitives = {}, views = new Map(); let cam = null;
  bot.viewer = new EventEmitter();
  const emitAll = (ev, p) => { for (const s of sockets) s.emit(ev, p); };
  bot.viewer.erase = (id) => { delete primitives[id]; emitAll('primitive', { id }); };
  bot.viewer.drawBoxGrid = (id, start, end, color = 'aqua') => { primitives[id] = { type: 'boxgrid', id, start, end, color }; emitAll('primitive', primitives[id]); };
  bot.viewer.drawLine = (id, points, color = 0xff0000) => { primitives[id] = { type: 'line', id, points, color }; emitAll('primitive', primitives[id]); };
  bot.viewer.drawPoints = (id, points, color = 0xff0000, size = 5) => { primitives[id] = { type: 'points', id, points, color, size }; emitAll('primitive', primitives[id]); };
  const camPacket = () => ({ pos: cam.pos, yaw: cam.yaw, pitch: cam.pitch, addMesh: false });
  bot.viewer.freecam = (a) => {
    if (a.on === false) { cam = null; return { on: false, note: 'reload the 3D page to get the orbit camera back' }; }
    if (!cam) cam = { pos: bot.entity.position.offset(0, bot.entity.eyeHeight, 0).clone(), yaw: bot.entity.yaw, pitch: bot.entity.pitch };
    const n = (v, lim) => Math.max(-lim, Math.min(lim, Number(v) || 0));
    const f = n(a.forward, 20), r = n(a.right, 20), u = n(a.up, 20), y = cam.yaw; // yaw 0 faces -z, like mineflayer
    cam.pos = cam.pos.offset(-Math.sin(y) * f + Math.cos(y) * r, u, -Math.cos(y) * f - Math.sin(y) * r); // right = (cos, -sin)
    cam.yaw += n(a.yaw, 360) * Math.PI / 180; cam.pitch = Math.max(-1.55, Math.min(1.55, cam.pitch + n(a.pitch, 180) * Math.PI / 180));
    emitAll('position', camPacket()); for (const w of views.values()) w.updatePosition(cam.pos);
    return { on: true, x: +cam.pos.x.toFixed(2), y: +cam.pos.y.toFixed(2), z: +cam.pos.z.toFixed(2), yaw: +(cam.yaw * 180 / Math.PI).toFixed(1), pitch: +(cam.pitch * 180 / Math.PI).toFixed(1) };
  };
  io.on('connection', (socket) => {
    socket.emit('version', bot.version); sockets.push(socket);
    const worldView = new WorldView(bot.world, viewDistance, (cam ? cam.pos : bot.entity.position), socket); views.set(socket, worldView); worldView.init(cam ? cam.pos : bot.entity.position);
    worldView.on('blockClicked', (b, f, bt) => bot.viewer.emit('blockClicked', b, f, bt));
    for (const id in primitives) socket.emit('primitive', primitives[id]);
    const botPosition = () => { if (cam) return; const p = { pos: bot.entity.position, yaw: bot.entity.yaw, addMesh: true }; if (firstPerson) p.pitch = bot.entity.pitch; socket.emit('position', p); worldView.updatePosition(bot.entity.position); };
    if (cam) socket.emit('position', camPacket());
    bot.on('move', botPosition); worldView.listenToBot(bot);
    socket.on('disconnect', () => { bot.removeListener('move', botPosition); worldView.removeListenersFromBot(bot); sockets.splice(sockets.indexOf(socket), 1); views.delete(socket); });
  });
  http.listen(port, '127.0.0.1');
  bot.viewer.close = () => { http.close(); for (const s of sockets) s.disconnect(); };
};
