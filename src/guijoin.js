'use strict';
// Auto GUI join: when the server opens a menu after join (compass, server selector...), click the configured item.
// steps: [{ name: 'compass' } | { slot: 13 }], one step per window that opens, in order. Max 5 steps.
const logger = require('./logger');
function validate(steps) {
  if (steps === undefined || steps === null || steps === '') return [];
  if (!Array.isArray(steps) || steps.length > 5) throw new Error('guiJoin must be a list of at most 5 steps');
  return steps.map((s) => {
    if (s && Number.isInteger(s.slot) && s.slot >= 0 && s.slot <= 90) return { slot: s.slot };
    if (s && typeof s.name === 'string' && s.name.trim() && s.name.length <= 40) return { name: s.name.trim().toLowerCase() };
    throw new Error('each guiJoin step needs a slot number or an item name');
  });
}
const text = (it) => `${it.name} ${it.displayName || ''} ${typeof it.customName === 'string' ? it.customName : JSON.stringify(it.customName || '')}`.toLowerCase();
function attach(bot, steps, delayMs = 600) {
  if (!steps || !steps.length) return;
  let i = 0;
  bot.on('windowOpen', (w) => {
    if (i >= steps.length) return;
    const step = steps[i++];
    setTimeout(async () => {
      try {
        let slot = step.slot;
        if (slot === undefined) { const it = w.containerItems().find((x) => text(x).includes(step.name)); if (!it) { logger.log(`[GUI] Menu opened but no item matching "${step.name}" found`); return; } slot = it.slot; }
        logger.log(`[GUI] Menu "${String(w.title).slice(0, 40)}": clicking slot ${slot}`);
        await bot.clickWindow(slot, 0, 0);
      } catch (e) { logger.log('[GUI] click failed: ' + e.message); }
    }, delayMs);
  });
}
module.exports = { validate, attach };
