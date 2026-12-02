# AFK client, Rust track: features

Status per feature: see `docs/PARITY.md` for run ids. Summary (PASS = proven in CI on our own server):

PASS: offline auth, auto-reconnect with backoff, anti-AFK, join command, scheduled online windows, Sonar antibot checks, map captcha park, SOCKS5 proxy per process, Discord webhook alerts (local receiver), stop conditions (hit / player near), inventory (equip, drop, 2x2 craft, chests, villager trading), auto GUI join, spam timer, chat history files, autoclicker 1-20 cps, move / look / goto pathfinding, BungeeCord server switch, macros (triggers join / timer / chat / death; chat, wait, waitChat, set, if, repeat, jump, runMacro, look, goto, sneak (packet only), click, gui, forEachPlayer, forEachItem, logout, reconnect; conditions has_item, player_near, inventory_full, health_below, food_below), simple menu macros for compass servers (select, useItem, waitWindow, guiClick by name/lore, openMenuAndClick, click-left auto-aim).

IMPLEMENTED, not fully proven: Microsoft device-code login (printed prompt tested, real login needs the owner).

PARTIAL: multi-bot manager (one process, CLI only), logs/chat view (stderr and chat files, no UI).

TODO: physics toggle.

Missing in Rust but present in Node (N/A or not planned): web dashboard, 3D viewer / minimap / tracers / waypoints, WASD drive and mouse pad, schematic export, community macro sharing, official spawner-farm macros, look-around toggle, HTTP CONNECT proxy, per-bot saved-message dropdown UI.

Auto-eat (F13): AUTOEAT=1, eats the best hotbar food when food drops below AUTOEAT_BELOW (default 14).

App inventory + server menus (F14): the binary speaks a JSON-lines control channel (CONTROL=1; the app always sets it). Stdin commands: state, click (left/right/shift/shift_right/drop/drop_all/swap+hotbar), close, select, use. Stdout pushes @@STATE {window, title, container_slots, total, slots[{i,name,item,count,lore}]} on every change. The Android app renders that as a 9-wide slot grid: tap = left click, long-press = the other click types and item details (name, count, lore), a Close-window button appears while a server menu is open, and the panel highlights when one opens. ADB hooks for tests: use_item, click_slot/click_button/click_hotbar extras.

"Capture": Node's FEATURES.md has no feature named "capture". The nearest things are captcha handling (Rust: park only, same as Node by rule), screenshots of the bot POV and schematic export (Node only, missing in Rust), and chat capture (Rust: chat history files, PASS). If Shaan meant something else, he should say which.

Android app (Rust): specialUse foreground service with WakeLock + high-perf WifiLock and START_STICKY resume (survives screen-off and service kills), fields for server / bots / prefix / options / macros, live log, inventory / server-menu panel (F14: tap/long-press clicks, close window, menu-open highlight), hotbar bar (select 1-9 + Use item), chat / command input, health-food-position status line, Microsoft device-code banner (copyable code + open link), battery-optimization exemption button, updater from GitHub Releases with SHA-256 verification, signed release APK. Status in PARITY.
