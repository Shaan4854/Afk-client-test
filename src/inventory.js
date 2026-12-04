'use strict';
// Inventory, container and villager-trade operations, exposed to the dashboard through a small RPC.
const bus = require('./bus'), state = require('./state'), logger = require('./logger');

const titleText = (t) => {
  if (typeof t === 'string') return t;
  const pretty = (s) => String(s).split('.').pop().replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  const walk = (j) => {
    if (typeof j === 'string') return j;
    if (!j || typeof j !== 'object') return '';
    if (j.translate) return pretty(j.translate);
    if (j.json) { const s = walk(j.json); if (s) return s; }
    return (j.text || (j.value && walk(j.value)) || '') + (j.extra || []).map(walk).join('');
  };
  try { const s = walk(t); if (s) return s; } catch {}
  try { const s = walk(JSON.parse(JSON.stringify(t))); if (s) return s; } catch {}
  try { const x = t && t.toString && t.toString(); if (x && x !== '[object Object]') return x; } catch {}
  return 'Window';
};
// On 1.21.x the window title can arrive as the literal string "[Object Object]" (chat-component
// NBT that prismarine did not decode). When that happens, name the window from its type instead.
const TITLE_BY_TYPE = { 'minecraft:generic_9x3': 'Chest', 'minecraft:generic_9x6': 'Large Chest', 'minecraft:hopper': 'Hopper', 'minecraft:dispenser': 'Dispenser', 'minecraft:dropper': 'Dropper', 'minecraft:crafting': 'Crafting Table', 'minecraft:furnace': 'Furnace', 'minecraft:blast_furnace': 'Blast Furnace', 'minecraft:smoker': 'Smoker', 'minecraft:anvil': 'Anvil', 'minecraft:enchantment': 'Enchanting Table', 'minecraft:villager': 'Villager', 'minecraft:merchant': 'Merchant', 'minecraft:shulker_box': 'Shulker Box', 'minecraft:beacon': 'Beacon', 'minecraft:brewing_stand': 'Brewing Stand', 'minecraft:loom': 'Loom', 'minecraft:stonecutter': 'Stonecutter', 'minecraft:grindstone': 'Grindstone', 'minecraft:cartography_table': 'Cartography Table', 'minecraft:smithing': 'Smithing Table' };
const windowTitle = (win) => {
  const t = titleText(win.title);
  if (t && !/\[object object\]/i.test(t)) return t;
  if (TITLE_BY_TYPE[win.type]) return TITLE_BY_TYPE[win.type];
  return String(win.type || 'window').split(':').pop().replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
};
// Lore lines (menus like server selectors put their description here). 1.20.5+ keeps them in the lore component, older versions in nbt display.Lore.
const comp = (j) => { if (typeof j === 'string') { try { const p = JSON.parse(j); if (p && typeof p === 'object') return comp(p); } catch {} return j; } if (Array.isArray(j)) return j.map(comp).join(''); if (!j || typeof j !== 'object') return ''; return (typeof j.text === 'string' ? j.text : '') + (j.extra ? j.extra.map(comp).join('') : ''); };
const simp = (d) => { const nbt = require('prismarine-nbt'); return d && typeof d === 'object' && d.type !== undefined && 'value' in d ? nbt.simplify(d) : d; };
const loreOf = (it) => {
  try {
    let list = it.customLore; list = simp(list);
    if (!Array.isArray(list)) return undefined;
    const out = list.map((x) => comp(simp(x))).filter((s) => s !== ''); return out.length ? out.slice(0, 12) : undefined;
  } catch { return undefined; }
};
// A server menu names its items with the custom_name component (1.20.5+) or display.Name; prismarine's displayName only knows the base item.
const labelOf = (it) => { try { const n = it.customName; if (n) { const s = comp(simp(n)); if (s) return s; } } catch {} return it.displayName; };
const item = (it) => it && { slot: it.slot, name: it.name, label: labelOf(it), count: it.count, lore: loreOf(it), ...(process.env.AFK_ITEMDEBUG ? { raw: (() => { try { return JSON.stringify({ l: it.customLore, c: (it.components || []).map((x) => x.type) }).slice(0, 600); } catch (e) { return String(e); } })() } : {}) };
const slots = (arr) => arr.map(item).filter(Boolean);
let win = null, villager = null;

// Mineflayer does not copy a container's player-inventory part back into bot.inventory when it closes,
// so after a chest or trade the local view can be stale. Copy it across (window slots inventoryStart.. = inventory 9..44).
function syncFrom(w, bot) {
  if (!w || w.inventoryStart === undefined) return;
  for (let i = 0; i < 36; i++) { const it = w.slots[w.inventoryStart + i]; const dst = 9 + i; const cur = bot.inventory.slots[dst];
    if (!it && cur) bot.inventory.updateSlot(dst, null); else if (it && (!cur || cur.type !== it.type || cur.count !== it.count)) bot.inventory.updateSlot(dst, it); }
}
function snapshot() {
  const bot = state.getBot(); if (!bot || !bot.inventory) return null;
  const inv = bot.inventory;
  return { held: bot.quickBarSlot, items: slots(inv.slots), armor: { head: item(inv.slots[5]), torso: item(inv.slots[6]), legs: item(inv.slots[7]), feet: item(inv.slots[8]), offhand: item(inv.slots[45]) } };
}
let timer = null;
function publish() { clearTimeout(timer); timer = setTimeout(() => { const s = snapshot(); if (s) bus.emit('status', { inventory: s }); }, 400); }
function attach(bot) {
  bot.once('spawn', () => { bot.inventory.on('updateSlot', publish); publish(); });
  // A menu opened by the server (e.g. a compass right-click) becomes the current window, so the app can show it and click its slots.
  bot.on('windowOpen', (w) => { win = w; });
  bot.on('windowClose', (w) => { if (win === w) win = null; if (villager === w) villager = null; });
  bot.once('end', () => { win = null; villager = null; });
}

const num = (v, name) => { if (!Number.isInteger(v) || v < 0 || v > 200) throw new Error(name + ' must be a slot number'); return v; };
const need = () => { const b = state.getBot(); if (!b) throw new Error('bot is not connected'); return b; };
const DEST = ['hand', 'head', 'torso', 'legs', 'feet', 'off-hand'];

async function rpc(op, a = {}) {
  const bot = need();
  switch (op) {
    case 'inventory': syncFrom(villager || win, bot); return snapshot();
    case 'equip': {
      const it = bot.inventory.slots[num(a.slot, 'slot')]; if (!it) throw new Error('slot is empty');
      const dest = DEST.includes(a.dest) ? a.dest : 'hand'; await bot.equip(it, dest); return { ok: true };
    }
    case 'drop': {
      const it = bot.inventory.slots[num(a.slot, 'slot')]; if (!it) throw new Error('slot is empty');
      const n = a.count === undefined ? it.count : Math.min(Number(a.count) || 0, it.count); if (n < 1) throw new Error('count must be 1 or more');
      await bot.toss(it.type, it.metadata, n); return { ok: true };
    }
    case 'craft': {
      const it = bot.registry.itemsByName[String(a.item)]; if (!it) throw new Error('unknown item');
      const rec = bot.recipesFor(it.id, null, 1, null)[0]; if (!rec) throw new Error('no 2x2 recipe you can make with what you carry');
      await bot.craft(rec, Math.min(Math.max(Number(a.count) || 1, 1), 64), null); return { ok: true };
    }
    case 'openChest': {
      if (win) { try { win.close ? bot.closeWindow(win) : 0; } catch {} win = null; }
      const ids = ['chest', 'trapped_chest', 'barrel', 'ender_chest', 'shulker_box'].map((n) => bot.registry.blocksByName[n]?.id).filter(Boolean);
      const find = () => a.x !== undefined ? bot.blockAt(new (require('vec3').Vec3)(a.x | 0, a.y | 0, a.z | 0)) : bot.findBlock({ matching: ids, maxDistance: 5 });
      let blk = find(); for (let i = 0; i < 6 && !blk; i++) { await new Promise((r) => setTimeout(r, 500)); blk = find(); }
      if (!blk) throw new Error('no container within reach (5 blocks)');
      const tmo = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('container did not open')), ms))]);
      try { win = await tmo(bot.openContainer(blk), 5000); } catch { try { bot.closeWindow(bot.currentWindow); } catch {} win = await tmo(bot.openContainer(blk), 5000); }
      return { title: windowTitle(win), slots: slots(win.containerItems()), inventoryStart: win.inventoryStart, type: win.type };
    }
    case 'window': { if (!win) throw new Error('no window open'); return { title: windowTitle(win), slots: slots(win.slots), inventoryStart: win.inventoryStart, type: win.type }; }
    case 'click': {
      // Works in an opened window (chest, server menu) and, with none open, in your own inventory. mode 0 = click (button 0 left, 1 right), 1 = shift-click, 2 = number-key swap (button = hotbar 0-8), 4 = drop key (button 0 = one, 1 = whole stack).
      const w = win || bot.inventory, mode = [0, 1, 2, 4].includes(a.mode) ? a.mode : 0;
      const button = mode === 2 ? (Number.isInteger(a.button) && a.button >= 0 && a.button <= 8 ? a.button : 0) : ([0, 1].includes(a.button) ? a.button : 0);
      await bot.clickWindow(num(a.slot, 'slot'), button, mode); return { ok: true, slots: slots(w.slots) };
    }
    case 'closeWindow': { syncFrom(villager || win, bot); const w = villager || win; if (w) { try { bot.closeWindow(w); } catch {} } win = null; villager = null; return { ok: true }; }
    case 'openVillager': {
      const e = bot.nearestEntity((x) => x.name === 'villager' && x.position.distanceTo(bot.entity.position) < 5); if (!e) throw new Error('no villager within reach (5 blocks)');
      villager = await bot.openVillager(e);
      return { trades: villager.trades.map((t, i) => ({ index: i, give: [t.inputItem1, t.inputItem2].filter(Boolean).map((x) => ({ name: x.name, count: x.count })), get: { name: t.outputItem.name, count: t.outputItem.count }, disabled: t.tradeDisabled, uses: t.nbTradeUses, max: t.maximumNbTradeUses })) };
    }
    case 'trade': {
      // Like shift-clicking the result in the game: repeats the chosen trade until the items or the villager's stock run out.
      if (!villager) throw new Error('no villager window open');
      const idx = num(a.index, 'index'), t = villager.trades[idx];
      if (!t) throw new Error('no such trade'); if (t.tradeDisabled) throw new Error('trade is sold out');
      let ok = false;
      for (let tries = 0; tries < 3 && !ok; tries++) { villager.selectedTrade = t; bot._client.write('select_trade', { slot: idx }); for (let i = 0; i < 8 && !ok; i++) { await new Promise((r) => setTimeout(r, 150)); ok = !!villager.slots[2]; } }
      if (!ok) throw new Error('server did not offer the result (missing items?)');
      await bot.clickWindow(2, 0, 1); await new Promise((r) => setTimeout(r, 500));
      return { ok: true };
    }
    case 'macroRun': if (!state.macroRun) throw new Error('no macros loaded'); state.macroRun(String(a.name)); return { ok: true };
    case 'move': {
      // (name clash guard: inventory 'move' uses from/to)
      if (a.dir === undefined) { await bot.moveSlotItem(num(a.from, 'from'), num(a.to, 'to')); return { ok: true }; }
      const DIRS = ['forward', 'back', 'left', 'right', 'jump', 'sneak', 'sprint']; if (!DIRS.includes(a.dir)) throw new Error('dir must be one of ' + DIRS.join(', '));
      const ms = Math.min(Math.max(Number(a.ms) || 500, 50), 10000);
      if (a.dir === 'sneak') { bot.setControlState('sneak', a.on !== false); return { ok: true, sneak: a.on !== false }; }
      bot.setControlState(a.dir, true); await new Promise((r) => setTimeout(r, ms)); bot.setControlState(a.dir, false); return { ok: true };
    }
    case 'lookAt': { const yaw = Number(a.yaw), pitch = Number(a.pitch); if (!Number.isFinite(yaw) || !Number.isFinite(pitch) || Math.abs(pitch) > 90) throw new Error('yaw and pitch (-90..90) in degrees'); await bot.look(yaw * Math.PI / 180, pitch * Math.PI / 180, true); return { ok: true }; }
    case 'goto': {
      if (!bot.pathfinder) throw new Error('pathfinder not loaded'); const { goals } = require('mineflayer-pathfinder');
      const x = Number(a.x), y = Number(a.y), z = Number(a.z); if (![x, y, z].every(Number.isFinite)) throw new Error('x, y, z required');
      bot.pathfinder.setGoal(new goals.GoalNear(x, y, z, 1)); return { ok: true, going: { x, y, z } };
    }
    case 'players': { const me = bot.entity.position; return { players: Object.values(bot.players).filter((p) => p.username !== bot.username).map((p) => ({ name: p.username, dist: p.entity ? +p.entity.position.distanceTo(me).toFixed(1) : null, ping: p.ping })) }; }
    case 'vitals': {
      const p = bot.entity && bot.entity.position;
      return { health: bot.health, food: bot.food, saturation: +(bot.foodSaturation || 0).toFixed(1), xp: bot.experience ? bot.experience.level : 0,
        pos: p && { x: Math.floor(p.x), y: Math.floor(p.y), z: Math.floor(p.z) },
        dimension: (bot.game && bot.game.dimension || '').replace('minecraft:', ''), ping: bot.player ? bot.player.ping : null,
        time: bot.time ? bot.time.timeOfDay : null };
    }
    case 'follow': {
      if (!bot.pathfinder) throw new Error('pathfinder not loaded'); const { goals } = require('mineflayer-pathfinder');
      if (a.stop || !a.name) { bot.pathfinder.setGoal(null); return { ok: true, following: null }; }
      const p = bot.players[String(a.name)]; if (!p || !p.entity) throw new Error(String(a.name) + ' is not within view distance');
      bot.pathfinder.setGoal(new goals.GoalFollow(p.entity, 2), true); return { ok: true, following: p.username };
    }
    case 'hotbar': { const n = Number(a.slot); if (!Number.isInteger(n) || n < 0 || n > 8) throw new Error('slot must be 0-8'); bot.setQuickBarSlot(n); return { ok: true, held: n }; }
    case 'useItem': { bot.activateItem(); return { ok: true }; }
    case 'stopGoto': if (bot.pathfinder) bot.pathfinder.setGoal(null); for (const k of ['forward', 'back', 'left', 'right', 'jump', 'sprint']) bot.setControlState(k, false); return { ok: true };
    case 'position': { const p = bot.entity.position; return { x: +p.x.toFixed(2), y: +p.y.toFixed(2), z: +p.z.toFixed(2), yaw: +(bot.entity.yaw * 180 / Math.PI).toFixed(1), pitch: +(bot.entity.pitch * 180 / Math.PI).toFixed(1), sneaking: !!bot.controlState.sneak }; }
    case 'minimap': {
      const R = Math.min(Math.max(Number(a.radius) || 16, 4), 24), c = bot.entity.position.floored(), V = require('vec3').Vec3, rows = [];
      for (let dz = -R; dz <= R; dz++) { const row = []; for (let dx = -R; dx <= R; dx++) {
        let name = null, y = c.y + 8; for (; y > c.y - 24; y--) { const b = bot.blockAt(new V(c.x + dx, y, c.z + dz), false); if (b && b.name !== 'air' && b.name !== 'cave_air' && b.name !== 'void_air') { name = b.name; break; } }
        row.push(name === null ? '' : name + '@' + (y - c.y)); } rows.push(row); }
      const ents = Object.values(bot.entities).filter((e) => e !== bot.entity && e.position && Math.abs(e.position.x - bot.entity.position.x) <= R && Math.abs(e.position.z - bot.entity.position.z) <= R).slice(0, 80).map((e) => ({ dx: +(e.position.x - bot.entity.position.x).toFixed(1), dz: +(e.position.z - bot.entity.position.z).toFixed(1), type: e.type, name: e.username || e.name || '' }));
      return { radius: R, center: { x: c.x, y: c.y, z: c.z }, yaw: +(bot.entity.yaw * 180 / Math.PI).toFixed(1), rows, entities: ents };
    }
    case 'clickStart': return require('./clicker').start(a.button, a.cps);
    case 'control': { // hold-to-drive (WASD). A failsafe releases every key 2 s after the last command, so a dropped browser tab never leaves the bot running.
      const KEYS = ['forward', 'back', 'left', 'right', 'jump', 'sprint', 'sneak']; if (!KEYS.includes(a.key)) throw new Error('key must be one of ' + KEYS.join(', '));
      bot.setControlState(a.key, a.on !== false); clearTimeout(bot.__ctlDog); bot.__ctlDog = setTimeout(() => { for (const k of KEYS) { try { bot.setControlState(k, false); } catch {} } }, 2000);
      return { ok: true, key: a.key, on: a.on !== false };
    }
    case 'lookDelta': { // mouse look: degrees to turn right (dx) and down (dy)
      const dx = Number(a.dx), dy = Number(a.dy); if (!Number.isFinite(dx) || !Number.isFinite(dy) || Math.abs(dx) > 360 || Math.abs(dy) > 180) throw new Error('dx (-360..360) and dy (-180..180) in degrees');
      const yaw = bot.entity.yaw - dx * Math.PI / 180, pitch = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, bot.entity.pitch - dy * Math.PI / 180)); await bot.look(yaw, pitch, true); return { ok: true, yaw: +(yaw * 180 / Math.PI).toFixed(1), pitch: +(pitch * 180 / Math.PI).toFixed(1) };
    }
    case 'mouse': { // one click at the crosshair: left attacks the entity in front (else swings), right uses the held item
      if (a.button === 'left') { const e = bot.entityAtCursor && bot.entityAtCursor(3.5); if (e) { bot.attack(e); return { ok: true, hit: e.name || e.type }; } bot.swingArm('right'); return { ok: true, hit: null }; }
      if (a.button === 'right') { bot.activateItem(); return { ok: true }; } throw new Error('button must be left or right');
    }
    case 'tracers': { if (!bot.viewer) throw new Error('turn the 3D view on for this bot first (tracers are drawn in it)'); return require('./viewer').setTracers(bot, a.on !== false); }
    case 'freecam': return require('./viewer').freecam(bot, a);
    case 'schematic': { const r = require('./schematic').build(bot, a); const { buf, ...meta } = r; return { ...meta, name: 'afk-export.schem', base64: buf.toString('base64') }; }
    case 'clickStop': require('./clicker').stop(); return { ok: true };
    case 'clickStatus': return require('./clicker').status();
    default: throw new Error('unknown op');
  }
}
module.exports = { rpc, attach, snapshot, _item: item };
