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
5. [ ] Auto GUI join (click through a join menu)
6. [ ] Macros (triggers, steps, loops, variables, share)
7. [ ] Spam chat/commands timer + saved messages
8. [ ] Chat history (stored)
9. [ ] Hold-click / autoclicker
10. [ ] Move/look/jump page, pathfinding, auto eat, sneak (verify what exists)
11. [ ] Bot POV view, freecam, minimap, waypoints, schematic export, WASD drive
