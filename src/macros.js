'use strict';
// Macro engine. A macro = trigger + steps. Max 10 macros per bot, max 50 steps (nested included).
// Triggers: join | timer {everySec} | chat {match} | death | manual
// Steps: chat{text} wait{sec} waitChat{match,timeoutSec} look{x,y,z} goto{x,y,z} sneak{on} jump click{button} gui{slot}
//        repeat{times,steps} logout reconnect set{var,value} if{cond,then,else} forEachPlayer{steps} forEachItem{steps} runMacro{name}
// Text fields accept {{var}}. forEachPlayer sets {{player}}; forEachItem sets {{item}} and {{count}}.
// Conditions: health_below{n} food_below{n} has_item{name,min} player_near{dist,name?} inventory_full var_equals{var,value} var_set{var} (plus not:true)
const logger = require('./logger'), state = require('./state');
const STEP_TYPES = new Set(['chat', 'wait', 'waitChat', 'look', 'goto', 'sneak', 'jump', 'click', 'gui', 'repeat', 'logout', 'reconnect', 'set', 'if', 'forEachPlayer', 'forEachItem', 'runMacro']);
const TRIGGERS = new Set(['join', 'timer', 'chat', 'death', 'manual']);
const num = (v, lo, hi, what) => { v = Number(v); if (!Number.isFinite(v) || v < lo || v > hi) throw new Error(`${what} must be ${lo} to ${hi}`); return v; };
const str = (v, max, what) => { if (typeof v !== 'string' || !v.trim() || v.length > max || /[\r\n\x00]/.test(v)) throw new Error(`${what} must be 1-${max} characters on one line`); return v.trim(); };
let count;
const CONDS = new Set(['health_below', 'food_below', 'has_item', 'player_near', 'inventory_full', 'var_equals', 'var_set']);
function cond(c) {
  if (!c || !CONDS.has(c.type)) throw new Error('unknown condition');
  const o = { type: c.type, not: !!c.not };
  if (c.type === 'health_below' || c.type === 'food_below') o.n = num(c.n, 1, 20, 'n');
  if (c.type === 'has_item') { o.name = str(c.name, 60, 'item name'); o.min = num(c.min ?? 1, 1, 2304, 'min'); }
  if (c.type === 'player_near') { o.dist = num(c.dist ?? 16, 1, 128, 'distance'); if (c.name) o.name = str(c.name, 20, 'player name'); }
  if (c.type === 'var_equals') { o.var = str(c.var, 20, 'var'); o.value = str(String(c.value ?? ''), 100, 'value'); }
  if (c.type === 'var_set') o.var = str(c.var, 20, 'var');
  return o;
}
function step(s, depth = 0) {
  if (!s || !STEP_TYPES.has(s.type)) throw new Error('unknown step type');
  if (++count > 50) throw new Error('too many steps (max 50)');
  switch (s.type) {
    case 'chat': return { type: 'chat', text: str(s.text, 200, 'chat text') };
    case 'wait': return { type: 'wait', sec: num(s.sec, 0, 3600, 'wait seconds') };
    case 'waitChat': return { type: 'waitChat', match: str(s.match, 100, 'match text'), timeoutSec: num(s.timeoutSec ?? 60, 1, 3600, 'timeout') };
    case 'look': case 'goto': return { type: s.type, x: num(s.x, -3e7, 3e7, 'x'), y: num(s.y, -64, 400, 'y'), z: num(s.z, -3e7, 3e7, 'z') };
    case 'sneak': return { type: 'sneak', on: !!s.on };
    case 'click': if (!['left', 'right'].includes(s.button)) throw new Error('click button must be left or right'); return { type: 'click', button: s.button };
    case 'gui': return { type: 'gui', slot: num(s.slot, 0, 90, 'slot') };
    case 'set': { const v = String(s.var || ''); if (!/^[a-zA-Z_][a-zA-Z0-9_]{0,20}$/.test(v)) throw new Error('variable names are letters, digits and _'); return { type: 'set', var: v, value: str(String(s.value ?? ''), 100, 'value') }; }
    case 'runMacro': return { type: 'runMacro', name: str(s.name, 40, 'macro name') };
    case 'forEachPlayer': case 'forEachItem': { if (depth >= 3) throw new Error('blocks can nest 3 levels at most'); if (!Array.isArray(s.steps) || !s.steps.length) throw new Error(s.type + ' needs steps'); return { type: s.type, steps: s.steps.map((x) => step(x, depth + 1)) }; }
    case 'if': { if (depth >= 3) throw new Error('blocks can nest 3 levels at most'); const c = cond(s.cond); if (!Array.isArray(s.then) || !s.then.length) throw new Error('if needs then steps'); return { type: 'if', cond: c, then: s.then.map((x) => step(x, depth + 1)), else: (s.else || []).map((x) => step(x, depth + 1)) }; }
    case 'repeat': { if (depth >= 3) throw new Error('repeat can nest 3 levels at most'); if (!Array.isArray(s.steps) || !s.steps.length) throw new Error('repeat needs steps'); return { type: 'repeat', times: num(s.times, 1, 100000, 'repeat times'), steps: s.steps.map((x) => step(x, depth + 1)) }; }
    default: return { type: s.type };
  }
}
function validate(list) {
  if (list === undefined || list === null || list === '') return [];
  if (!Array.isArray(list) || list.length > 10) throw new Error('macros must be a list of at most 10');
  return list.map((m) => {
    if (!m || !TRIGGERS.has(m.trigger?.type)) throw new Error('macro trigger must be join, timer, chat, death or manual');
    count = 0;
    const t = { type: m.trigger.type };
    if (t.type === 'timer') t.everySec = num(m.trigger.everySec, 5, 86400, 'timer seconds');
    if (t.type === 'chat') t.match = str(m.trigger.match, 100, 'chat trigger text');
    if (!Array.isArray(m.steps) || !m.steps.length) throw new Error('macro needs steps');
    return { name: str(m.name, 40, 'macro name'), trigger: t, steps: m.steps.map((s) => step(s)) };
  });
}

function attach(bot, macros) {
  if (!macros || !macros.length) return;
  let dead = false; const timers = new Set(); const running = new Set();
  const sleep = (ms) => new Promise((res) => { const t = setTimeout(() => { timers.delete(t); res(); }, ms); timers.add(t); });
  const waitChat = (match, sec) => new Promise((res) => { const f = (m) => { if (m.toString().toLowerCase().includes(match.toLowerCase())) { done(true); } }; const t = setTimeout(() => done(false), sec * 1000); function done(v) { clearTimeout(t); bot.off('message', f); res(v); } bot.on('message', f); });
  const tpl = (t, ctx) => String(t).replace(/\{\{(\w+)\}\}/g, (_, k) => (ctx.vars[k] ?? ''));
  const test = (c, ctx) => { let r = false; switch (c.type) {
    case 'health_below': r = bot.health < c.n; break; case 'food_below': r = bot.food < c.n; break;
    case 'has_item': r = bot.inventory.items().filter((i) => i.name === c.name).reduce((a, i) => a + i.count, 0) >= c.min; break;
    case 'player_near': r = Object.values(bot.entities).some((e) => e.type === 'player' && e !== bot.entity && (!c.name || e.username === c.name) && e.position.distanceTo(bot.entity.position) <= c.dist); break;
    case 'inventory_full': r = bot.inventory.emptySlotCount() === 0; break;
    case 'var_equals': r = String(ctx.vars[c.var] ?? '') === c.value; break; case 'var_set': r = ctx.vars[c.var] !== undefined && ctx.vars[c.var] !== ''; break; }
    return c.not ? !r : r; };
  async function exec(steps, name, ctx = { vars: {}, depth: 0 }) {
    for (const s of steps) {
      if (dead) return;
      switch (s.type) {
        case 'set': ctx.vars[s.var] = tpl(s.value, ctx); break;
        case 'if': await exec(test(s.cond, ctx) ? s.then : s.else, name, ctx); break;
        case 'forEachPlayer': { const names = Object.values(bot.players).map((p) => p.username).filter((n) => n && n !== bot.username).slice(0, 50); for (const n of names) { if (dead) return; ctx.vars.player = n; await exec(s.steps, name, ctx); } break; }
        case 'forEachItem': { const items = bot.inventory.items().slice(0, 50).map((i) => ({ n: i.name, c: i.count })); for (const i of items) { if (dead) return; ctx.vars.item = i.n; ctx.vars.count = String(i.c); await exec(s.steps, name, ctx); } break; }
        case 'runMacro': { const m = macros.find((x) => x.name === s.name); if (!m) { logger.log(`[Macro ${name}] runMacro: no macro "${s.name}"`); break; } if (ctx.depth >= 3) { logger.log(`[Macro ${name}] runMacro nesting too deep`); break; } await exec(m.steps, m.name, { vars: ctx.vars, depth: ctx.depth + 1 }); break; }
        case 'chat': bot.chat(tpl(s.text, ctx)); break;
        case 'wait': await sleep(s.sec * 1000); break;
        case 'waitChat': if (!await waitChat(tpl(s.match, ctx), s.timeoutSec)) { logger.log(`[Macro ${name}] waitChat timed out: ${s.match}`); } break;
        case 'look': await bot.lookAt(new (require('vec3').Vec3)(s.x, s.y, s.z), true); break;
        case 'goto': { if (!bot.pathfinder) { logger.log(`[Macro ${name}] goto needs the pathfinder`); break; } const { goals } = require('mineflayer-pathfinder'); await Promise.race([bot.pathfinder.goto(new goals.GoalNear(s.x, s.y, s.z, 1)), sleep(120000)]); break; }
        case 'sneak': bot.setControlState('sneak', s.on); break;
        case 'jump': bot.setControlState('jump', true); await sleep(250); bot.setControlState('jump', false); break;
        case 'click': if (s.button === 'left') { const e = bot.entityAtCursor && bot.entityAtCursor(3.5); e ? bot.attack(e) : bot.swingArm('right'); } else bot.activateItem(); break;
        case 'gui': if (bot.currentWindow) await bot.clickWindow(s.slot, 0, 0); else logger.log(`[Macro ${name}] gui: no window open`); break;
        case 'repeat': for (let i = 0; i < s.times && !dead; i++) await exec(s.steps, name, ctx); break;
        case 'logout': state.flags.stopped = true; logger.log(`[Macro ${name}] logout`); bot.quit(); return;
        case 'reconnect': logger.log(`[Macro ${name}] reconnect`); bot.quit(); return;
      }
    }
  }
  async function run(m) {
    if (dead || running.has(m.name)) return; running.add(m.name);
    logger.log(`[Macro] ${m.name}: started`);
    try { await exec(m.steps, m.name); logger.log(`[Macro] ${m.name}: finished`); } catch (e) { logger.log(`[Macro ${m.name}] error: ${e.message}`); } finally { running.delete(m.name); }
  }
  state.macroRun = (name) => { const m = macros.find((x) => x.name === name); if (!m) throw new Error('no such macro'); run(m); return true; };
  bot.once('spawn', () => {
    macros.filter((m) => m.trigger.type === 'join').forEach(run);
    macros.filter((m) => m.trigger.type === 'timer').forEach((m) => { const iv = setInterval(() => run(m), m.trigger.everySec * 1000); timers.add(iv); });
  });
  bot.on('death', () => macros.filter((m) => m.trigger.type === 'death').forEach(run));
  bot.on('message', (j) => { const t = j.toString().toLowerCase(); if (t.includes(`<${bot.username.toLowerCase()}>`)) return; macros.filter((m) => m.trigger.type === 'chat' && t.includes(m.trigger.match.toLowerCase())).forEach(run); });
  const stop = () => { dead = true; timers.forEach((t) => { clearTimeout(t); clearInterval(t); }); timers.clear(); delete state.macroRun; };
  bot.once('end', stop); bot._client.once('end', stop);
}
module.exports = { validate, attach };
