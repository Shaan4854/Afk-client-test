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

## Shared test protocol (identical cases on both tracks)

| ID | Test | Pass condition | Node | Rust |
| --- | --- | --- | --- | --- |
| B1 | Join + chat | bot joins, its chat line appears in the server log | PASS | PASS (spike) |
| B2 | Swarm bench N=1/5/10/20 | RSS total + per-bot and CPU% recorded; 5 s settle after join, 20 s sample, one process per N | measured separately (~130 MB, ~3% core per bot, Node 18); identical-protocol rerun pending | PASS (run 46818428873) |
| B3 | Auto-reconnect | server killed and restarted; bot rejoins within 60 s; rejoin time recorded | PASS | TODO |
| B4 | Anti-AFK | position changes on a schedule; server logs movement | PASS | TODO |
| B5 | Verify / map-captcha park | Sonar-style verification makes the bot park and wait for a human; it never solves the captcha | PASS (sonar-captcha job) | TODO (protocol-level detect + park) |
| B6 | Android run | runs inside an Android emulator (API 33, 3 GB), joins via 10.0.2.2, RSS/CPU measured for 1/3/5 bots | IN PROGRESS (APK boots; embedded Node port-3000 issue open) | IN PROGRESS (arm64 compiles; emulator job being added) |

Rows that only exist on Node (3D viewer, minimap, tracers, WASD drive,
dashboard UI) are N/A for Rust, not PASS.

## Feature parity checklist

| Feature | Node | Rust | Notes |
| --- | --- | --- | --- |
| Offline auth | PASS | PASS | azalea `Account::offline` |
| Microsoft device-code login | PASS | TODO | device-code flow over HTTP; big item |
| Multi-bot manager + web dashboard | PASS | PARTIAL | Rust swarm runs in ONE process (that is the point); dashboard N/A short-term, CLI first |
| Auto-reconnect with backoff | PASS | TODO | B3 |
| Anti-AFK, physics toggle | PASS | TODO | B4 |
| Logs with kick reason, chat view, commands | PASS | PARTIAL | stderr logs only |
| Join command after login | PASS | TODO | |
| Scheduled online windows | PASS | TODO | |
| Antibot passes (Sonar, Grim-safe) | PASS | TODO | B5 |
| Map captcha -> human park | PASS | TODO | B5 |
| Per-bot proxy (SOCKS5/HTTP) | PASS | TODO | |
| Discord webhook alerts | PASS | TODO | |
| Stop conditions (hit / player near) | PASS | TODO | |
| Inventory / equip / drop / craft / chests / trading | PASS | TODO | |
| Auto GUI join | PASS | TODO | needs AfkTestKit ported to Rust CI |
| Macros engine | PASS | TODO | |
| Spam timer + saved messages | PASS | TODO | |
| Chat history | PASS | TODO | |
| Autoclicker 1-20/s | PASS | TODO | |
| Move / look / goto pathfinding | PASS | TODO | azalea ships a pathfinder |
| 3D viewer / minimap / tracers / schematic | PASS | N/A | Node-only rows |

## Measured numbers so far

Rust, azalea 0.11.0 swarm, one process per N, local Paper 1.21.4 on the same
GitHub ubuntu-latest runner (4-core x86_64), view-distance 4, idle bots
(commit 13bd703, CI run 46818428873):

| Bots | RSS total | RSS/bot | CPU total |
| --- | --- | --- | --- |
| 1 | 26 MB | 26 MB | 2.0% |
| 5 | 31 MB | 6.2 MB | 2.8% |
| 10 | 35 MB | 3.5 MB | 4.9% |
| 20 | 38.5 MB | 1.9 MB | 7.3% |

Node reference (its own staging test, Node 18): ~130 MB RAM, ~3% of a core,
~8 KB/s per bot. Rerun with the identical B2 protocol is pending on the Node
side; treat as approximate until then.

Honest limits: bots idle (one chat message, 20 s sample); x86_64 CI runner,
not a phone; network KB/s not measured on Rust yet; arm64 binary compiles but
has not run on Android yet.

## Next milestones (Rust track, in order)

1. B6: Android emulator run (x86_64-android build in an API-33 emulator,
   RSS/CPU for 1/3/5 bots) to match the Node android-app emu test.
2. B3: auto-reconnect with backoff.
3. B4: anti-AFK movement.
4. B5: verify / captcha park (detect, park, wait for human).
5. Microsoft device-code login research (azalea issues/Discord, Reddit;
   Gemini Task+Neon when needed).
