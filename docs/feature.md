# Features and status (Node client, branch android-app)

Status: DONE (tested), UI-GAP (backend works, new app UI does not show it yet; the Classic dashboard at /index.html has it), MANUAL, UNTESTABLE.

| Feature | Backend | New app UI (app.html) | Classic dashboard |
| --- | --- | --- | --- |
| Multi-bot manager, add/delete bot, Java offline login | DONE | DONE | DONE |
| Microsoft device-code login | DONE | DONE (Settings/More tab) | DONE |
| Auto-reconnect, fast rejoin after antibot | DONE | n/a | n/a |
| Anti-AFK, physics, auto eat, auto respawn, look-around toggles | DONE | DONE (Settings/More tab) | DONE |
| Console: logs, chat, send chat/commands | DONE | DONE | DONE |
| Chat history (30 days) | DONE | DONE (Settings/More tab) | DONE |
| Join command, GUI auto-join, scheduled windows, autostart | DONE | DONE (Settings/More tab) | DONE |
| Per-bot proxy, Discord alerts, stop conditions | DONE | DONE (Settings/More tab) | DONE |
| Spam chat/commands, saved messages | DONE | DONE (Settings/More tab) | DONE |
| Macros (editor, official, share codes, library) | DONE | run only (buttons) | DONE |
| Autoclicker / hold-click | DONE | DONE (Hold, Hit) | DONE |
| Controls: d-pad, jump, sneak, sprint, follow, use item | DONE | DONE | partial |
| Inventory, equip, drop, hotbar, chests, villager trade | DONE | DONE (no villager UI) | DONE |
| Map (top-down), waypoints, goto | DONE | map DONE, waypoints DONE (Settings/More tab) | DONE |
| Server vitals op | DONE | DONE (Settings/More tab) | n/a |
| 3D view, tracers, freecam | DONE (1.21.1/1.21.4) | DONE (Settings/More tab) | DONE |
| Schematic export | DONE | DONE (Settings/More tab) | DONE |
| Captcha shown to a human + needs-human park | DONE | DONE (banner with image + answer box) | DONE |
| Theme picker, 10 themes | n/a | DONE | n/a |
| In-app auto-update + signed release APK | DONE (CI verified) | DONE | n/a |
| Real Discord delivery | UNTESTABLE | | |
| Captcha answered by a human | MANUAL | | |

Details and test table: docs/FEATURES.md. Tests live in test/.

Layout (app UI): Controls tab (chat box, large d-pad, Jump/Sprint/Sneak/Turn/Hit/Follow), Map tab with its own d-pad, compact controls bar kept at the bottom on Console, Inventory and Map. The captcha banner is capped in height (image tap to enlarge) so controls and the answer box stay on screen. Checked by test/app-layout.js at 390x844, 360x640, 320x568.
