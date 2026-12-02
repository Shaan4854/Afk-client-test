'use strict';
// Hold-click / autoclicker, 1-20 clicks per second. left = attack what you look at (else swing), right = use held item.
const state = require('./state'), logger = require('./logger');
let timer = null, cfg = null;
function stop() { clearInterval(timer); timer = null; cfg = null; }
function start(button, cps) {
  const bot = state.getBot(); if (!bot) throw new Error('bot is not connected');
  if (!['left', 'right'].includes(button)) throw new Error('button must be left or right');
  cps = Number(cps); if (!Number.isFinite(cps) || cps < 1 || cps > 20) throw new Error('clicks per second must be 1 to 20');
  stop(); cfg = { button, cps };
  timer = setInterval(() => { const b = state.getBot(); if (!b) return stop(); try {
    if (button === 'left') { const e = b.entityAtCursor && b.entityAtCursor(3.5); if (e) b.attack(e); else b.swingArm('right'); } else b.activateItem();
  } catch {} }, Math.round(1000 / cps));
  logger.log(`[Click] ${button} click at ${cps}/s`); return { ok: true, on: true, ...cfg };
}
const status = () => cfg ? { on: true, ...cfg } : { on: false };
module.exports = { start, stop, status };
