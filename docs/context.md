# Context / handover

Owner: Shaan. Goal: his own Minecraft Java (1.21+) AFK client, tested only on his own local server.

## Tracks
- Node client (this branch android-app): mineflayer manager + web UI, packaged as an Android app with nodejs-mobile (Node 18, sql.js, worker_threads bots).
- Rust client (branch rust-spike, separate agent): azalea-based, the owner's chosen main client. Do not touch from this branch.
- phase2-features: desktop Node client, PR #2 open, not merged.

## Layout
- src/: bot core (connection, features, macros, inventory ops, proxy, captcha park). src/manager/: HTTP + socket.io API, OPS allowlist for inv ops.
- public/app.html: new controller UI (Console / Inventory / Map). public/index.html: Classic dashboard with every setting. public/themes/: theme CSS + index.json.
- android/: Kotlin shell, Updater.kt, nodejs-mobile. .github/workflows/android.yml: build, sign, publish the android-latest prerelease, emulator test.
- test/: suites (run with /usr/bin/node v22 locally). test/app-ui.js covers the app UI.

## Run
- Desktop: npm start (manager on a port, admin token in data/admin-token, header x-admin-token).
- Android: install AFK-Client-release.apk from the android-latest prerelease: https://github.com/Shaan4854/Afk-client-test/releases/tag/android-latest

## Gotchas
- Prismarine delivers window titles as "[Object Object]" on 1.21.x; src/inventory.js names windows from the type.
- After adding an inv op, restart the manager, not just the worker.
- Headless Chrome caches app.html; use a cache-busting query when testing.
- Rules and limits: docs/rule.md. Features: docs/feature.md.
