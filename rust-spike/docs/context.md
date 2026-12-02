# AFK client, Rust track: context

What this is: an AFK / multi-bot Minecraft Java client written in Rust (azalea 0.11.0, Minecraft 1.21.4, pinned nightly-2024-12-20). It lives on branch `rust-spike`, folder `rust-spike/` of Shaan4854/Afk-client-test. The Node client (branches `phase2-features`, `android-app`) is a separate track with the same goals. Parity status is in `docs/PARITY.md`.

Why Rust: one process runs N bots (about 27 MB for 1 bot, 37 MB for 20, measured in CI on an x86_64 runner), and the same binary runs on Android.

Pieces:
- `rust-spike/src/main.rs`: the client (CLI: `azalea-spike <bots> <host[:port]>`, options through environment variables, listed at the top of the file).
- `rust-spike/vendor/`: patched azalea crates (fixes needed for Sonar, BungeeCord and chunk handling).
- `rust-spike/testplugin/`: test-only Paper plugin (menus, fake compass).
- `rust-spike/android-app/`: Android app that runs the binary as a foreground service, with an in-app updater (GitHub Releases, tags `rust-v<versionCode>`) and a signed release APK.
- `.github/workflows/rust-spike.yml`: every feature has a CI job on an own local Paper server (Sonar, BungeeCord, emulator included). No local builds exist; CI is the only proof.

Owner: Shaan Ansari. Talks Hinglish on WhatsApp. He tests only BungeeCord connections on the real app himself; everything else is CI-proved.
