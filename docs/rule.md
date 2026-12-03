# Rules, decisions and limits

## Hard rules (from the owner)
- Minecraft Java 1.21+ only. No Bedrock.
- Own local server only for all tests. No third-party servers.
- No payments, no hosting.
- No automatic captcha solver. A captcha is shown to a human and the bot parks (needs-human) until answered.
- Secrets (tokens, keystore, passwords, webhooks, proxy URLs) never go in the repo, chat, logs or docs.
- Git: plain pushes to a feature branch only. No force-push, no deletes, never push main, no merge to main until the owner says "merge" explicitly. PR #2 (phase2-features to main) is open and unmerged.
- Never push failing work. After every push report: commit, one-line summary, CI link, honest test status, real screenshots (never fake).

## Decisions
- Main client: Rust (owner's choice, 2 Dec). The Node client stays stable and is built in parallel (owner approved).
- Design: the owner has not picked a design. All 10 Stitch themes ship as a user-selectable picker (variables-only CSS in public/themes, choice saved per device).
- Android release: one signing key kept only as a CI secret, same key always, versionCode = CI run number, APKs are arm64-v8a only (x86_64 is built in CI only for the emulator test).
- Auto-update: the app checks the android-latest GitHub prerelease. Android still needs a one-tap install confirm (no silent route without root or device owner).
- Stop condition "log out if hit" fires on any health loss, by design.

## Known limits
- Real Discord delivery, spawner farms on third-party servers, and a human-answered captcha in CI are untestable or manual only.
- 3D view supports 1.21.1 and 1.21.4 only. It is orbit, not free-fly.
- Themes change colors and fonts only, not layout.
- Headless Chrome cannot prove WebGL (3D) screenshots.
- Node on Android uses about 130-150 MB per bot. Rust is far lighter.

## Standing UI rules
- The captcha banner always has a close (X) button at its top-right. It closes the banner for that captcha, a new captcha reopens it, and the banner auto-hides after the answer is submitted. The Rust UI must do the same. CI: test/app-captcha.js (screenshot app-captcha-x.png, X in a red box).
- D-pad placement (10:11 AM 3 Dec, replaces the earlier rule): a large d-pad on the Controls tab, a small d-pad under the map on the Map tab, NO d-pad on Inventory or Console. The Inventory tab has action buttons instead, in the sticky BOTTOM bar where the d-pad used to be (Select, Left click, Right click, Shift-click, Drop). Node and Rust must match. CI: test/app-layout.js.
- Layout (11:30 PM 3 Dec, ChatCraft-style, layout and interaction only, no branding): the app opens on a Home list of bot cards (name, host, state dot, Start/Stop) with a round + button for Add bot. Tapping a card opens that bot; the back arrow returns to the list. Inside a bot: pill chat input, big touch targets, bottom tab bar (Console, Inventory, Map, Controls, Settings, More) reachable with one hand. The d-pad and Inventory bar rules above still hold. Notes: docs/ui-findings-chatcraft.md. CI: test/app-home.js.
- Inventory look (11:30 PM 3 Dec): real-Minecraft style. Grey panel, bevelled slots, item icons with stack counts bottom-right, armor row (helmet, chest, legs, boots) plus offhand slot, 27 main slots, 9 hotbar slots with the held one framed white. Icons are drawn in code (no third-party textures, no licence issue). Tap behaviour is unchanged. CI: test/app-inv.js.
