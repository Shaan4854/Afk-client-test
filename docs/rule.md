# Standing UI rules (both tracks: Node app and Rust app)

Requested by the owner 2026-12-03 06:56 IST (relayed by the main agent).
Applies to every UI we ship, both tracks.

## Captcha / "needs a human" banner

1. Every captcha or human-needed banner MUST have a dismiss (X) icon at its
   top corner. Tapping it hides the banner.
2. A dismissed banner stays dismissed for THAT captcha. If a NEW captcha
   arrives (new map id), the banner shows again.
3. After the human submits an answer and the send succeeds, the banner
   auto-hides (and reappears only if the server asks again).
4. The banner never covers or disables the controls: the d-pad / control bar
   stays visible and usable while the banner is up.

CI: the emulator test asserts the banner has the dismiss icon, that tapping
it hides the banner, and that the controls are still visible; the evidence
screenshot marks the X with a red box.

The bot never solves a captcha itself. The app only shows the map and relays
the human's answer.
