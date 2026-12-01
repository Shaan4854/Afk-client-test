# Feature checklist (approved by the owner, Bedrock excluded)

Rules: Java 1.21+ only. Test on the owner's own local server only. No auto captcha solver. No payments or hosting. No PR yet. Plain pushes to phase2-features.

## Done
- [x] Multi-bot manager + web dashboard (local)
- [x] Java offline + Microsoft device-code login
- [x] Auto-reconnect with backoff, fast rejoin after antibot
- [x] Anti-AFK, physics toggle (persisted per bot)
- [x] Logs with kick reason, chat view and commands
- [x] Join command after login
- [x] Scheduled online windows
- [x] Antibot passes (Sonar, Grim-safe)
- [x] Map captcha shown for a human + needs-human park

## Queue (priority order)
1. [x] Per-bot IP proxy (SOCKS5/HTTP CONNECT, encrypted at rest, masked in API). No VPN-block bypass.
2. [x] Alerts: Discord webhooks (joined, kick, captcha needed, parked, stopped). Rate limited, URL stored encrypted.
3. [x] Stop conditions: log out if hit, log out if a player appears (no reconnect, Start to resume)
4. [x] Inventory view, equip, drop, 2x2 craft, chests (open, take), villager trading (repeat like shift-click). API: POST /api/bots/:id/inv/:op
5. [x] Auto GUI join (click menu items by name or slot, up to 5 steps) - logic-tested with a fake bot, no live menu plugin available
6. [x] Macros: triggers join/timer/chat/death/manual; steps chat, wait, waitChat, look, goto, sneak, jump, click, gui, repeat, logout, reconnect. JSON editor in the dashboard. Also done: variables + {{templating}}, if/else (health, food, item, player near, inventory full, variable), forEachPlayer/forEachItem, runMacro, official templates (sell menu, sell axe, spawner protect, greet). Not done: community sharing, spawner farms.
7. [x] Spam chat/commands timer (fixed or random). Saved messages done (per bot, dashboard Star button + dropdown).
8. [x] Chat history (stored 30 days, 5000 lines per bot, GET /api/bots/:id/chat)
9. [x] Hold-click / autoclicker 1-20 per second (left attacks what you look at, right uses item)
10. [x] Move/look/jump/sneak controls, pathfinding goto, position (API + dashboard Movement panel). Auto eat + anti-AFK + auto respawn + look-around toggles are now checkboxes in the dashboard (POST /api/bots/:id/toggle); auto-eat verified live.
11. [~] Bot POV: DONE top-down map (block colours, entities, facing) + waypoints (save, go, delete). 3D world view (prismarine-viewer, three.js) per bot, on 127.0.0.1 only, tested that it starts and serves; versions 1.21.1 and 1.21.4 only (library limit, 1.21.8 shows a message), VISUAL RENDER NOT VERIFIED (headless Chrome here could not capture WebGL). NOT DONE: freecam, tracers, zoom, schematic export, WASD drive, mouse play.

## Final step (after all features are built)
- [ ] Tests get written via Gemini using the owner's Google account in the browser. Parent arranges this. Do not start it before the build is finished.

Note: stop condition 'log out if hit' triggers on ANY health loss (fall, fire, suffocation too), by design: an AFK bot that is losing health is in danger.
