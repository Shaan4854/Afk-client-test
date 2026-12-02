# AFK client, Rust track: rules and limits

Rules (from the owner):
- Java 1.21+ only (azalea 0.11.0 = 1.21.4). Bedrock excluded.
- Tests run on our own local Paper / Sonar / BungeeCord servers inside the CI runner. Never on third-party servers from CI. The owner tests his own server himself.
- No automatic captcha solving. On a captcha the bot parks and waits for a human (`CAPTCHA_PARK=1`), never answers it, never retries. Do not send chat or commands while a captcha is pending (a chat line can be read as a wrong answer).
- No payments, no hosting, no new accounts.
- Microsoft login: device code only, and only the owner enters the code. Tokens are cached on the device and never logged.
- Passwords and keys never go into the repo, commits, logs or chat. The release signing key lives only in GitHub secrets (RUST_KEYSTORE_B64, RUST_KS_PASS, RUST_KEY_ALIAS). The public key fingerprint is checked by CI (`android-app/CERT_SHA256.txt`).
- Plain pushes to `rust-spike` only. `main`, `phase2-features`, `android-app` are not touched by this track.

Known limits (honest):
- Sneak: the PlayerInput packet is sent but the server never registered it in CI. Not server-verified.
- Left click is a view-ray approximation. It attacks entities (auto-aims at the nearest living entity within 4.5 blocks). It does not mine or place blocks.
- Proxy: SOCKS5 only (azalea 0.11.0 has no HTTP CONNECT).
- Real Discord delivery is untested (local receiver only).
- Menu macros were tested against a fake plugin menu, not a real server.
- F14 window clicks (left/right/shift/swap/close) and the app's menu rendering were tested against the same fake compass plugin and a local chest-free Paper; a real server menu (BlockFun etc.) is untested and the window title comes from the OpenScreen packet as plain text (no colors).
- No dashboard, no 3D view: the Rust client is CLI plus the Android app.
- Android: one-tap install of an update uses the system installer; CI proves check, download and APK validity, not the final tap. Android 15 limits `dataSync` foreground services to about 6 hours.
- Benchmarks are idle bots on an x86_64 runner, not a phone.
