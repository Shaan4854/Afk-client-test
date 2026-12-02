# AFK client on Android (branch android-app)

Runs the same Node AFK client locally on the phone. The app is a small Kotlin shell around
nodejs-mobile (Node 18). A foreground service keeps Node alive. A WebView shows the local
dashboard at 127.0.0.1:3000. The access token is passed in the URL fragment (`#t=`).

Own servers only. Java Edition 1.21+ only. No Bedrock. No automatic captcha solver:
captchas stay human-in-the-loop.

## Modes
- Local (this phone): Node runs inside the app.
- Remote (own VPS): the app points at your own VPS dashboard. Later phase, dialog only for now.

## What changed for Node 18
- `node:sqlite` is missing on Node 18, so `src/manager/sqljs-adapter.js` (sql.js) stands in.
  `db.js` falls back to it automatically, or when `AFK_SQLJS` is set.
- Bots run in `worker_threads` (`AFK_THREADS`) instead of child processes.
- mineflayer declares `engines >= 22` but works on Node 18 (tested, `test/android-node18.js`).
- libnode needs `libc++_shared.so` (bundled).

## Not on Android
3D view, canvas minimap and ViaProxy. Use a 1.21.x server directly.

## Build
GitHub Actions workflow `android.yml`: job `node18` (tests), job `apk` (builds the debug APK,
uploads `afk-client-debug-apk`, runs it in an API 33 AOSP x86_64 emulator with 3 GB RAM).

## Measured (CI emulator, not a phone)
Run 46828977346, commit d650f4e, protocol: 5 s settle, 20 s sample, whole app.

| bots | PSS MB | RSS MB | CPU % of one core |
|---|---|---|---|
| 1 | 205 | 336 | 3 |
| 3 | 305 | 436 | 8 |
| 5 | 452 | 583 | 14 |

About 50 MB per extra bot. Emulator numbers are not phone numbers.

## Limits
- Battery saver, OEM background killers and Doze can stop the service. Disable battery
  optimization for the app and keep the foreground notification.
- Phones with less than 4 GB RAM may kill the app with many bots.
- Emulator tested only, no physical phone test yet.
