'use strict';
// Ready-made macros the owner can insert from the dashboard and edit. All use only the generic steps in macros.js.
module.exports = [
  { id: 'sell-menu', label: 'Sell menu: run /sell all whenever the inventory is full',
    macro: { name: 'Sell menu', trigger: { type: 'timer', everySec: 10 }, steps: [{ type: 'if', cond: { type: 'inventory_full' }, then: [{ type: 'chat', text: '/sell all' }, { type: 'wait', sec: 2 }] }] } },
  { id: 'sell-axe', label: 'Sell axe: sneak, look at the sky and keep swinging',
    macro: { name: 'Sell axe', trigger: { type: 'manual' }, steps: [{ type: 'sneak', on: true }, { type: 'look', x: 0, y: 400, z: 0 }, { type: 'repeat', times: 1000, steps: [{ type: 'click', button: 'right' }, { type: 'wait', sec: 0.5 }] }] } },
  { id: 'spawner-protect', label: 'Spawner protect: keep mining, log out if a stranger shows up',
    macro: { name: 'Spawner protect', trigger: { type: 'manual' }, steps: [{ type: 'repeat', times: 5000, steps: [{ type: 'if', cond: { type: 'player_near', dist: 24 }, then: [{ type: 'logout' }] }, { type: 'click', button: 'left' }, { type: 'wait', sec: 0.4 }] }] } },
  { id: 'greet-players', label: 'Greet each player in range (uses for-each)',
    macro: { name: 'Greet players', trigger: { type: 'manual' }, steps: [{ type: 'forEachPlayer', steps: [{ type: 'chat', text: 'hello {{player}}' }, { type: 'wait', sec: 3 }] }] } },
  { id: 'spawner-grinder', label: 'Spawner grinder: stand at the spawner, keep attacking, log out if a stranger shows up (edit the look target)',
    macro: { name: 'Spawner grinder', trigger: { type: 'manual' }, steps: [{ type: 'look', x: 0, y: 64, z: 0 }, { type: 'repeat', times: 20000, steps: [{ type: 'if', cond: { type: 'player_near', dist: 24 }, then: [{ type: 'logout' }] }, { type: 'click', button: 'left' }, { type: 'wait', sec: 0.6 }] }] } },
  { id: 'spawner-loot-sell', label: 'Spawner loot: every 5 min sell the loot when the inventory is full',
    macro: { name: 'Spawner loot sell', trigger: { type: 'timer', everySec: 300 }, steps: [{ type: 'if', cond: { type: 'inventory_full' }, then: [{ type: 'chat', text: '/sell all' }] }] } },
];
