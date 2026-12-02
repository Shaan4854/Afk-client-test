# Features and status (Node client, branch android-app)

Status: DONE (tested), UI-GAP (backend works, new app UI does not show it yet; the Classic dashboard at /index.html has it), MANUAL, UNTESTABLE.

| Feature | Backend | New app UI (app.html) | Classic dashboard |
| --- | --- | --- | --- |
| Multi-bot manager, add/delete bot, Java offline login | DONE | DONE | DONE |
| Microsoft device-code login | DONE | UI-GAP | DONE |
| Auto-reconnect, fast rejoin after antibot | DONE | n/a | n/a |
| Anti-AFK, physics, auto eat, auto respawn, look-around toggles | DONE | UI-GAP | DONE |
| Console: logs, chat, send chat/commands | DONE | DONE | DONE |
| Chat history (30 days) | DONE | UI-GAP | DONE |
| Join command, GUI auto-join, scheduled windows, autostart | DONE | UI-GAP | DONE |
| Per-bot proxy, Discord alerts, stop conditions | DONE | UI-GAP | DONE |
| Spam chat/commands, saved messages | DONE | UI-GAP | DONE |
| Macros (editor, official, share codes, library) | DONE | run only (buttons) | DONE |
| Autoclicker / hold-click | DONE | DONE (Hold, Hit) | DONE |
| Controls: d-pad, jump, sneak, sprint, follow, use item | DONE | DONE | partial |
| Inventory, equip, drop, hotbar, chests, villager trade | DONE | DONE (no villager UI) | DONE |
| Map (top-down), waypoints, goto | DONE | map DONE, waypoints UI-GAP | DONE |
| Server vitals op | DONE | UI-GAP | n/a |
| 3D view, tracers, freecam | DONE (1.21.1/1.21.4) | UI-GAP | DONE |
| Schematic export | DONE | UI-GAP | DONE |
| Captcha shown to a human + needs-human park | DONE | UI-GAP (no captcha panel) | DONE |
| Theme picker, 10 themes | n/a | DONE | n/a |
| In-app auto-update + signed release APK | DONE (CI verified) | DONE | n/a |
| Real Discord delivery | UNTESTABLE | | |
| Captcha answered by a human | MANUAL | | |

Details and test table: docs/FEATURES.md. Tests live in test/.
