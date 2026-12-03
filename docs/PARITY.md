# Parallel tracks: Node vs Rust parity protocol

Owner instruction (WhatsApp, 2026-12-02 11:18 IST): keep the Node track and the
Rust track separate, develop both in parallel, run the same tests on both,
research Reddit/forums when stuck, and ask Gemini when needed. Gemini sessions
always use Task mode with the Neon model (owner instruction 11:19 IST).

Tracks:

- **Node**: branches `phase2-features` / `android-app`, agent "AFK client
  Phase 1". Feature checklist: `docs/FEATURES.md` @ 771b38b.
- **Rust**: branch `rust-spike`, folder `rust-spike/`, agent "Rust AFK client
  parallel track". Stack: azalea 0.11.0+mc1.21.4, pinned nightly-2024-12-20.

Rules (both tracks): Java 1.21+ only. Own local Paper server inside the CI
runner only, never third-party servers. No auto captcha solver. No payments or
hosting. Plain pushes to the track's own branch; never touch the other
track's branches.

## Shared server setup

Paper 1.21.4, offline mode, 127.0.0.1:25565 (0.0.0.0 for emulator jobs),
view-distance 4, simulation-distance 4, survival/easy, 1 GB heap.

- Node: `scripts/ci/start-paper.sh` + AfkTestKit plugin.
- Rust: `rust-spike/scripts/start-paper.sh` (same config, no plugin yet; the
  plugin gets ported when a Rust test needs it, e.g. GUI-join).
- Sonar variant (B5): `rust-spike/scripts/start-sonar-paper.sh` mirrors the
  Node track's `scripts/ci/start-sonar-paper.sh` (Sonar 2.1.53, map-captcha
  ALWAYS, 20 s max-duration).

## Shared test protocol (identical cases on both tracks)

| ID | Test | Pass condition | Node | Rust |
| --- | --- | --- | --- | --- |
| B1 | Join + chat | bot joins, its chat line appears in the server log | PASS | PASS |
| B2 | Swarm bench N=1/5/10/20 | RSS total + per-bot and CPU% recorded; 5 s settle after join, 20 s sample, one process per N | measured separately (~130 MB, ~3% core per bot, Node 18); identical-protocol rerun pending | PASS (latest: run 46835901294) |
| B3 | Auto-reconnect | server killed and restarted; bot rejoins within 60 s; rejoin time recorded | PASS | PASS (3/3 rejoined 10-11 s after server-up) |
| B4 | Anti-AFK | position changes on a schedule; server logs movement | PASS | PASS (1.6-2.1 blocks per cycle) |
| B5 | Verify / map-captcha park | Sonar-style verification makes the bot park and wait for a human; it never solves the captcha | PASS (sonar-captcha job) | PASS (run 46835901294) |
| B6 | Android run | runs inside an Android emulator (API 33, 3 GB), joins via 10.0.2.2, RSS/CPU measured for 1/3/5 bots | PASS (plain AOSP image) | PASS (plain AOSP image, run 46835901294) |

Rows that only exist on Node (3D viewer, minimap, tracers, WASD drive,
dashboard UI) are N/A for Rust, not PASS.

## Feature parity checklist

| Feature | Node | Rust | Notes |
| --- | --- | --- | --- |
| Offline auth | PASS | PASS | azalea `Account::offline` |
| Microsoft device-code login | PASS | IMPLEMENTED (CI-tested printed prompt only; run 46888481332). Real link + cached silent re-login untested, needs owner phone | docs/MSA-RESEARCH.md: azalea-auth device-code + cache file; CI asserts printed-code format; the one-time link needs the owner's phone, outside CI |
| Multi-bot manager + web dashboard | PASS | PASS | Rust swarm runs in ONE process (that is the point). Web UI shipped (run 47037737883, rust-v99): localhost dashboard in the app's WebView - multi-bot select/start/stop, Console/Inventory/Map/Controls/Settings/More tabs, 11 themes |
| Auto-reconnect with backoff | PASS | PASS | B3; azalea SwarmEvent::Disconnect + add_and_retry_forever_with_opts |
| Anti-AFK, physics toggle | PASS | PASS | B4 anti-AFK. Physics toggle: PHYSICS=0 via a vendored azalea-physics patch (NoPhysics marker skips ai_step/travel for the bot; position packets still sent). azalea 0.11.0 has no built-in switch, unlike mineflayer's bot.physicsEnabled |
| Logs with kick reason, chat view, commands | PASS | PASS | Web UI console: live chat/log view with timestamps, command + chat send, saved-messages list; binary still logs to stderr |
| Join command after login | PASS | PASS | F4: JOIN_CMD sent once ~2s after login; CI checks the server log |
| Scheduled online windows | PASS | PASS | F5: SCHEDULE=HH:MM-HH:MM, waits, logs out, rejoins; CI uses a window around the current time |
| Antibot passes (Sonar, Grim-safe) | PASS | PASS | B5 |
| Map captcha -> human park | PASS | PASS | B5; parks, never solves, never retries |
| Per-bot proxy (SOCKS5) | PASS | PASS | F1: PROXY=ip:port per process; JoinOpts::proxy persists on reconnect; local stub proves traffic flows through it. HTTP CONNECT not supported by azalea 0.11.0 (SOCKS5 only) |
| Discord webhook alerts | PASS | PASS | F2: joined/disconnected/parked/stop alerts, 1/s rate limit; CI uses a local receiver, real Discord delivery untestable (same as Node) |
| Stop conditions (hit / player near) | PASS | PASS | F3: any health loss or an outside player in the tab list logs the bot out and blocks auto-reconnect (manual restart = Start) |
| Inventory / equip / drop / craft / chests / trading | PASS | PASS | F6: equip hotbar slot, drop stack, 2x2 craft (logs -> planks), take-all from nearest chest, villager trading (1 emerald -> 3 bread via ServerboundInteract + SelectTrade) all PASS (run 46885803276). Flaky in CI: on head d888ba5 the same binary failed different rows on two attempts (goto/inventory/trading, then craft/trading; run 46914122177), so the movement job now retries each phase once and reports the first-try failures (`first_try_failed` in the summary line) |
| Auto GUI join | PASS | PASS | F12: GUI_STEPS=name:X;slot:N; same test-only AfkTestKit plugin as Node (copied unchanged to rust-spike/testplugin); CI: click by name, by slot, missing item clicks nothing (run 46875209532) |
| Macros engine | PASS | PASS (trigger subset) | F11 MACRO_FILE steps PASS (run 46869545357). F11b trigger macros PASS (run 46893378276): join, timer, chat, death triggers; set+{{var}}, if (health_below/food_below/var_equals/var_set, not), runMacro, repeat, jump, wait, chat. F11c PASS (run 46934312261, first try): look, goto, click left/right, waitChat, gui (no-window path), forEachPlayer, forEachItem, logout, reconnect, has_item, player_near, inventory_full. Sneak: PlayerInput packet is sent, NOT server-verified (the server never registered it in CI, also not via the sneak_time stat). Click left = view-ray approximation of vanilla raycast (entities only, no block mining/placing); right = use item. Tests run on a flat world with mob spawning off and convergent slime clears for determinism (/kill splits big slimes into smaller ones; a single pass leaves a fresh swarm that soaks up clicks and shoves the bot - root cause of the F11d auto-aim red and several movement flakes, fixed 91a3257, full suite green run 46984644407). |
| Simple menu macros (compass servers) | N/A (new) | PASS | F11d, run 46984644407, all rows first try, fake compass plugin (test-only): select {item|slot}, useItem {item}, waitWindow, guiClick {item,lore,slot}, openMenuAndClick {item,option}, click left auto-aim (nearest living entity within 4.5 blocks, aim:false to disable). Name match: exact custom name first, then case-insensitive contains (name or item kind); lore case-insensitive contains. Negative cases click nothing. Only tested against the fake plugin menu, not a real server |
| Auto-eat | PASS (dashboard toggle, verified live) | PASS (run 46958855865, first try) | F13: AUTOEAT=1, AUTOEAT_BELOW (default 14): picks the best hotbar food (golden_carrot > cooked meats > bread > ...), selects it, uses it, 2 s check. CI: hunger effect + 5 bread, bot counted 1 left after eating |
| App inventory + server-menu window control | PARTIAL (guiClick only, no right/shift/swap, no window rendering) | PASS binary (run 46958855865, all 9 checks) + PASS app (apk-emu, run 46970833340, all 12 checks incl. sha256) | F14: CONTROL=1 JSON-lines channel (stdin cmds state/click/close/select/use, stdout @@STATE pushes with window title + every slot's name/count/lore); Android app renders the open server menu or player inventory as a 9-wide grid, tap = left click, long-press = right/shift/shift-right/drop/drop-all/swap-to-hotbar, Close-window button, auto-highlight when a menu opens. CI: binary-level stdin test against the fake compass plugin (F14 scenario in compass-test.py: state/left/right/shift/swap/close + lore), apk-emu test opens the Game Menu through the app and clicks Lifesteal from the app, screenshots |
| Sonar gravity+vehicle checks | PASS | PASS (Sonar log: "rs0 has been verified successfully", run 46911947877, sonar-checks job) | Needed 6 vendored azalea fixes (relative teleport flags, ClientTickEnd, chunk applied before SectionBlocksUpdate, SetHeldSlot/Swing echo, boat/minecart riding packets, MoveVehicle onGround). Sonar kicks a freshly verified player once, the probe rejoins; rejoin result: see next run. Vehicle check is built into Sonar (no plugin). |
| BungeeCord server switch (1.20.2+ config phase) | n/a | PASS (run 46911947877, bungee job, own BungeeCord + 2 Paper, `/server two`) | Cause: azalea 0.11.0 Login handler deadlocked (write+read lock on the same world Arc when the new server has the same world name). Fixed in vendored azalea-client. Forced resource pack in the lobby: reproduced a config-phase stall (client answered only Accepted, Paper held the bot in config) and fixed it by also sending SuccessfullyLoaded (6828012); bungee job PASS with PACK=1 on runs 46974762355 and 46984644407. |
| Spam timer + saved messages | PASS | PASS | F7: SPAM_MESSAGES + SPAM_SECS loop |
| Chat history | PASS | PASS | F8: CHAT_LOG_DIR per-bot log; 5000-line rotation implemented but not yet tested |
| Autoclicker 1-20/s | PASS | PASS | F9: AUTOCLICK_CPS, respects attack cooldown; CI kills a NoAI zombie (20 to 12 to 4 to dead) |
| Move / look / goto pathfinding | PASS | PASS | F10: GOTO_REL via azalea pathfinder; CI: arrives within 6 blocks horizontally of the target and stays; flaky in CI, see the inventory row (nearest reachable point if the target is on unreachable terrain; errors seen 0.05-3.5) |
| Android app (Rust) + signed release APK + updater (release 1 = GitHub release rust-v74, run 46949522902, emulator test green on it) | PASS (separate Node app) | PASS in emulator (run 46935708317 first test) | App runs the Rust binary as a foreground service (server, bots, prefix, options, macros JSON, live log). Release APK signed with one persistent key (CI secrets), cert SHA-256 pinned in android-app/CERT_SHA256.txt, versionCode = CI run number, not debug-signed. Emulator (API 33): installed release apk, 1 bot joined the local Paper through the app, updater saw a newer fake release, downloaded a valid APK (15.4 MB, pkg gg.afk.rust), did not offer an update when current, stop from the app made the bot leave. NOT proven: the final system-installer tap (not automatable headless); real GitHub release feed (see release rows); BungeeCord on the real app is for the owner to test. Android 15 limits dataSync foreground services to ~6 h. Full web UI in a WebView (run 47037737883): 6 tabs, 11 themes, captcha banner with dismiss X, minimap with tap-to-walk + small d-pad, inventory click modes + Drop held in a sticky bottom bar, waypoints, macro editor; update banner is a dismissible top row |
| 3D viewer / minimap / tracers / schematic | PASS | N/A | Node-only rows |
| 'Capture' | not a Node feature name | n/a | Node's FEATURES.md has no feature called capture. Closest: captcha park (both PASS), POV screenshots + schematic export (Node only, MISSING in Rust), chat history capture (both PASS). Waiting for the owner to confirm what he means. Also missing in Rust vs Node: look-around toggle, community macro sharing, spawner-farm macros, 3D POV viewer, tracers, schematic export. (Auto-eat F13, waypoints, d-pad drive, minimap and the dashboard are now in the Rust app, run 47037737883.) Docs: rust-spike/docs/{context,feature,rule}.md |

## Measured numbers so far

Rust, azalea 0.11.0 swarm, one process per N, local Paper 1.21.4 on the same
GitHub ubuntu-latest runner (4-core x86_64), view-distance 4, idle bots
(commit 58ff28e, CI run 46835901294):

| Bots | RSS total | RSS/bot | CPU total |
| --- | --- | --- | --- |
| 1 | 26.7 MB | 26.7 MB | 2.2% |
| 5 | 30.9 MB | 6.2 MB | 4.2% |
| 10 | 36.2 MB | 3.6 MB | 5.7% |
| 20 | 37.1 MB | 1.9 MB | 7.7% |

Android emulator (plain AOSP API 33 x86_64, 3 GB, bots join via 10.0.2.2,
same run): 1 bot 27.9 MB / 3.0% CPU, 3 bots 29.5 MB / 4.2%, 5 bots 30.4 MB /
5.7%.

Node reference (its own staging test, Node 18): ~130 MB RAM, ~3% of a core,
~8 KB/s per bot. Rerun with the identical B2 protocol is pending on the Node
side; treat as approximate until then.

Honest limits: bots idle (one chat message, 20 s sample); x86_64 CI runner,
not a phone; network KB/s not measured on Rust yet.

## Next milestones (Rust track, in order)

