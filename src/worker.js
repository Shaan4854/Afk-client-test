'use strict';
// One bot per process. The old single-bot modules (state/connection/features/
// commands) are reused unchanged: each worker process has its own state
// singleton, so bots can't interfere. The manager talks to us over IPC.
const state = require('./state');
const bus = require('./bus');
const logger = require('./logger');

process.on('uncaughtException', (e) => {
  const text = `[!] Uncaught exception: ${String(e?.stack || e).slice(0, 1500)}`;
  logger.rawLog(text); logger.flushLogs();
  // also straight to the manager: in a worker_thread the buffered log can be lost when the thread exits right after
  try { if (process.connected) process.send({ type: 'logBatch', payload: [{ msg: text, type: 'error', time: new Date().toLocaleTimeString() }] }, () => {}); } catch {}
  setTimeout(() => process.exit(1), 400);
});
process.on('unhandledRejection', (r) => { logger.rawLog(`[!] Unhandled rejection: ${r?.stack || r}`); logger.flushLogs(); });

const send = (type, payload) => { if (process.connected) process.send({ type, payload }, () => {}); };
for (const ev of ['logBatch', 'status', 'toggles', 'stats', 'event']) bus.on(ev, (p) => send(ev, p));
// state.publicConfig() already strips the password.

let started = false;
process.on('message', (m) => {
  if (!m) return;
  if (m.type === 'start' && !started) {
    started = true;
    const cfg = { guiPort: 0, ...m.cfg };
    state.setConfig(cfg);
    for (const [k, v] of Object.entries(cfg.toggles || {})) if (k in state.flags && typeof v === 'boolean') state.flags[k] = v;
    require('./commands'); // subscribes itself to bus 'command'
    require('./connection').connect();
  } else if (m.type === 'command' && typeof m.line === 'string') {
    logger.log(`[GUI] Command: ${m.line}`);
    bus.emit('command', m.line.trim());
  } else if (m.type === 'captcha' && typeof m.answer === 'string' && /^[A-Za-z0-9]{1,16}$/.test(m.answer)) {
    // A human typed this answer in the dashboard. Sent as plain chat only.
    const b = state.getBot();
    if (b) { logger.log('[Human] Sending the captcha answer typed in the dashboard.'); state.flags.humanAnsweredAt = Date.now(); b.chat(m.answer); }
  } else if (m.type === 'rpc' && typeof m.id === 'number') {
    require('./inventory').rpc(String(m.op), m.args || {}).then((r) => send('rpc', { id: m.id, result: r }), (e) => (process.env.AFK_DBG_RPC && console.log(e.stack), send('rpc', { id: m.id, error: String(e.message || e).slice(0, 200) })));
  } else if (m.type === 'toggle' && typeof m.key === 'string' && typeof m.value === 'boolean' && ['autoEatEnabled', 'antiAfkEnabled', 'autoRespawnEnabled', 'cameraEnabled'].includes(m.key)) {
    state.flags[m.key] = m.value; logger.log(`[GUI] ${m.key} = ${m.value}`); bus.emit('toggles', state.getToggles());
  } else if (m.type === 'stop') {
    const b = state.getBot(); try { b && b.quit(); } catch {}
    setTimeout(() => process.exit(0), 300);
  }
});
process.on('disconnect', () => process.exit(0));
send('ready', {});
