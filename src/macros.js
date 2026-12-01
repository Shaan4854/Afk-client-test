'use strict';
// Macro engine. A macro = trigger + steps. Max 10 macros per bot, max 50 steps (nested included).
// Triggers: join | timer {everySec} | chat {match} | death | manual
// Steps: chat{text} wait{sec} waitChat{match,timeoutSec} look{x,y,z} goto{x,y,z} sneak{on} jump click{button} gui{slot}
//        repeat{times,steps} logout reconnect
const logger = require('./logger'), state = require('./state');
const STEP_TYPES = new Set(['chat', 'wait', 'waitChat', 'look', 'goto', 'sneak', 'jump', 'click', 'gui', 'repeat', 'logout', 'reconnect']);
const TRIGGERS = new Set(['join', 'timer', 'chat', 'death', 'manual']);
const num = (v, lo, hi, what) => { v = Number(v); if (!Number.isFinite(v) || v < lo || v > hi) throw new Error(`${what} must be ${lo} to ${hi}`); return v; };
const str = (v, max, what) => { if (typeof v !== 'string' || !v.trim() || v.length > max || /[\r\n\x00]/.test(v)) throw new Error(`${what} must be 1-${max} characters on one line`); return v.trim(); };
let count;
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
    case 'repeat': { if (depth >= 2) throw new Error('repeat can nest 2 levels at most'); if (!Array.isArray(s.steps) || !s.steps.length) throw new Error('repeat needs steps'); return { type: 'repeat', times: num(s.times, 1, 1000, 'repeat times'), steps: s.steps.map((x) => step(x, depth + 1)) }; }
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
  async function exec(steps, name) {
    for (const s of steps) {
      if (dead) return;
      switch (s.type) {
        case 'chat': bot.chat(s.text); break;
        case 'wait': await sleep(s.sec * 1000); break;
        case 'waitChat': if (!await waitChat(s.match, s.timeoutSec)) { logger.log(`[Macro ${name}] waitChat timed out: ${s.match}`); } break;
        case 'look': await bot.lookAt(new (require('vec3').Vec3)(s.x, s.y, s.z), true); break;
        case 'goto': { if (!bot.pathfinder) { logger.log(`[Macro ${name}] goto needs the pathfinder`); break; } const { goals } = require('mineflayer-pathfinder'); await Promise.race([bot.pathfinder.goto(new goals.GoalNear(s.x, s.y, s.z, 1)), sleep(120000)]); break; }
        case 'sneak': bot.setControlState('sneak', s.on); break;
        case 'jump': bot.setControlState('jump', true); await sleep(250); bot.setControlState('jump', false); break;
        case 'click': if (s.button === 'left') { const e = bot.entityAtCursor && bot.entityAtCursor(3.5); e ? bot.attack(e) : bot.swingArm('right'); } else bot.activateItem(); break;
        case 'gui': if (bot.currentWindow) await bot.clickWindow(s.slot, 0, 0); else logger.log(`[Macro ${name}] gui: no window open`); break;
        case 'repeat': for (let i = 0; i < s.times && !dead; i++) await exec(s.steps, name); break;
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
