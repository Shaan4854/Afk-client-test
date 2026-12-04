'use strict';
const http = require('http');
const path = require('path');
const express = require('express');
const { Server } = require('socket.io');
const db = require('./db');
const sessions = require('./sessions');
const { tokenOk, ADMIN_TOKEN } = require('./crypto');

function snapshotAll() { return db.list().map((b) => { const x = { ...b, ...sessions.get(b.id).snapshot() }; if (x.status && x.status.captcha) x.status = { ...x.status, captcha: true }; return x; }); }

function start(port = Number(process.env.PORT) || 3000, host = process.env.HOST || '127.0.0.1') {
  const app = express();
  const srv = http.createServer(app);
  const io = new Server(srv);
  app.use(express.json({ limit: '20kb' }));
  app.use(express.static(path.join(__dirname, '..', '..', 'public')));

  const auth = (req, res, next) => tokenOk(req.get('x-admin-token')) ? next() : res.status(401).json({ error: 'unauthorized' });
  const wrap = (fn) => async (req, res) => { try { res.json(await fn(req)) } catch (e) { res.status(400).json({ error: e.message }) } };
  const sid = (req) => { const id = Number(req.params.id); if (!db.get(id)) throw new Error('no such bot'); return id; };
  const bcast = () => io.emit('bots', snapshotAll());

  app.get('/api/bots', auth, wrap(() => snapshotAll()));
  app.post('/api/bots', auth, wrap((req) => { const b = db.create(req.body || {}); bcast(); return b; }));
  app.patch('/api/bots/:id', auth, wrap((req) => { const b = db.update(sid(req), req.body || {}); bcast(); return b; }));
  app.delete('/api/bots/:id', auth, wrap((req) => { const id = sid(req); sessions.drop(id); db.remove(id); bcast(); return { ok: true }; }));
  app.post('/api/bots/:id/start', auth, wrap(async (req) => { await sessions.get(sid(req)).start(); return { ok: true }; }));
  app.post('/api/bots/:id/stop', auth, wrap((req) => { sessions.get(sid(req)).stop(); return { ok: true }; }));
  app.post('/api/bots/:id/command', auth, wrap((req) => { const line = req.body?.line; if (typeof line !== 'string' || !line.trim()) throw new Error('line (string) required'); sessions.get(sid(req)).command(line); return { ok: true }; }));
  app.get('/api/bots/:id/logs', auth, wrap((req) => { const n = Math.min(300, Math.max(1, Number(req.query.n) || 100)); return { logs: (sessions.get(sid(req)).logs || []).slice(-n) }; }));
  app.get('/api/bots/:id/captcha', auth, wrap((req) => { const st = sessions.get(sid(req)).snapshot().status || {}; return { png: (st.captcha && st.captcha.png) || null }; }));
  app.post('/api/bots/:id/captcha', auth, wrap((req) => { sessions.get(sid(req)).captcha(req.body?.answer); return { ok: true }; }));
  const OPS = new Set(['follow', 'players', 'vitals', 'hotbar', 'useItem', 'inventory', 'equip', 'drop', 'move', 'craft', 'openChest', 'window', 'click', 'closeWindow', 'openVillager', 'trade', 'clickStart', 'clickStop', 'clickStatus', 'macroRun', 'lookAt', 'goto', 'stopGoto', 'position', 'minimap', 'control', 'lookDelta', 'mouse', 'tracers', 'freecam', 'schematic']);
  app.post('/api/bots/:id/inv/:op', auth, wrap((req) => { if (!OPS.has(req.params.op)) throw new Error('unknown op'); return sessions.get(sid(req)).rpc(req.params.op, req.body || {}); }));
  app.get('/api/bots/:id/chat', auth, wrap((req) => db.chatHistory(sid(req), Number(req.query.limit) || 200)));
  app.get('/api/bots/:id/saved', auth, wrap((req) => db.getSaved(sid(req))));
  app.put('/api/bots/:id/saved', auth, wrap((req) => db.setSaved(sid(req), req.body?.messages)));
  app.get('/api/bots/:id/waypoints', auth, wrap((req) => db.getWaypoints(sid(req))));
  app.put('/api/bots/:id/waypoints', auth, wrap((req) => db.setWaypoints(sid(req), req.body?.waypoints)));
  app.post('/api/bots/:id/toggle', auth, wrap((req) => sessions.get(sid(req)).toggle(req.body?.key, req.body?.value)));
  app.get('/api/official-macros', auth, wrap(() => require('../official-macros')));
  app.get('/api/community-macros', auth, wrap(() => require('../community').library()));
  app.post('/api/macros/export', auth, wrap((req) => ({ code: require('../community').encode(req.body?.macro) })));
  app.post('/api/macros/import', auth, wrap((req) => ({ macro: require('../community').decode(req.body?.code) })));
  const T = require('../textures');
  app.get('/api/textures', auth, wrap(() => T.status()));
  app.post('/api/textures/download', auth, wrap((req) => T.download(req.body && req.body.version)));
  app.post('/api/textures/upload', auth, express.raw({ type: '*/*', limit: '120mb' }), wrap((req) => { if (!Buffer.isBuffer(req.body) || !req.body.length) throw new Error('send the jar or zip as the request body'); return T.fromUpload(req.body); }));
  app.delete('/api/textures', auth, wrap(() => T.remove()));
  app.get('/api/textures/file/:kind/:name', auth, (req, res) => { const p = T.file(req.params.kind, String(req.params.name).replace(/\.png$/, '')); if (!p) return res.status(404).end(); res.set('cache-control', 'private, max-age=3600'); res.type('png').sendFile(p); });
  app.get('/api/health', (_q, r) => r.json({ ok: true }));

  io.use((socket, next) => tokenOk(socket.handshake.auth?.token) ? next() : next(new Error('unauthorized')));
  io.on('connection', (socket) => {
    socket.emit('bots', snapshotAll());
    socket.on('subscribe', (id) => {
      id = Number(id); if (!db.get(id)) return;
      for (const r of [...socket.rooms]) if (r.startsWith('bot:')) socket.leave(r);
      socket.join(`bot:${id}`);
      const s = sessions.get(id);
      socket.emit('logHistory', { id, logs: s.logs });
      socket.emit('state', s.snapshot());
    });
  });
  // Wire each session's events into its own room. Rooms are created lazily.
  const wired = new WeakSet();
  const wire = (s) => {
    if (wired.has(s)) return; wired.add(s);
    s.on('log', (b) => io.to(`bot:${s.id}`).emit('logBatch', { id: s.id, batch: b }));
    s.on('stats', (st) => io.to(`bot:${s.id}`).emit('stats', { id: s.id, stats: st }));
    s.on('state', () => { io.to(`bot:${s.id}`).emit('state', s.snapshot()); bcast(); });
  };
  const origGet = sessions.get;
  sessions.get = (id) => { const s = origGet(id); wire(s); return s; };

  return new Promise((resolve) => srv.listen(port, host, () => resolve({ srv, io, port: srv.address().port, token: ADMIN_TOKEN })));
}
module.exports = { start };
