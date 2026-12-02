# MSA (Microsoft account) device-code login — research notes

Rust track, azalea 0.11.0 / MC 1.21.4. Research done 2 Dec 2026.
Sources (all read this session):
- https://azalea.rs/azalea_auth/fn.auth.html
- https://azalea.rs/azalea_auth/fn.get_ms_link_code.html
- https://azalea.rs/azalea_auth/struct.AuthOpts.html

## Decision: use azalea-auth's device-code flow, with a cache file

azalea ships its own auth crate (`azalea-auth`) that implements the Microsoft
OAuth2 device-code flow — the same flow mineflayer's `prismarine-auth` uses on
the Node track. No browser, no webview, works headless.

### First run (interactive, once)

1. `azalea_auth::get_ms_link_code(&client, None, None)` returns
   `verification_uri` (microsoft.com/link) and a `user_code`.
2. The CLI prints: "Go to <verification_uri> and enter the code <user_code>".
   The user does this on their phone — nothing to type on the device running
   the bot.
3. `azalea_auth::get_ms_auth_token(&client, res, None)` polls Microsoft until
   the user completes the link (or it expires).
4. `get_minecraft_token` exchanges the MS token for a Minecraft access token;
   `get_profile` fetches the player's name/uuid.

Or simply `azalea_auth::auth(cache_key, AuthOpts { cache_file: Some(path), .. })`
which wraps the whole chain and prints the code itself.

### Every run after that (non-interactive)

With `AuthOpts.cache_file` set, azalea-auth caches the refresh token after the
first link. Later runs reuse it silently. This is what makes it AFK-friendly:
one phone link, then the bot restarts/reconnects forever without the user.

`Account::microsoft(email)` in azalea does the same via a cache in the
Minecraft dir; we will call azalea-auth directly so the cache path is explicit
(e.g. `~/.config/afk-client/auth-cache.json`, mode 600, gitignored).

### Options

- `check_ownership`: leave `false` (default). It fails for Game Pass accounts
  and the profile fetch already proves ownership.
- `client_id` / `scope`: leave default (Microsoft's device-code client).
  Custom branding is unnecessary for a personal AFK client.

## Testing constraint

- Our local Paper server runs offline mode, so unit/CI tests keep using
  `Account::offline(name)`. MSA auth cannot be exercised in CI without a real
  Microsoft account.
- The one-time device-code link needs Shaan to open microsoft.com/link on his
  phone with his own account. That is a manual, user-driven step — flagged to
  the parent; do not attempt to automate around it.
- CI-level test for this milestone: code path compiles and, when `MSA=1` is
  set without a cache, the client prints the link+code and waits (assert the
  printed code format), never panics.

## Parity with the Node track

Node side: mineflayer + `prismarine-auth` — same Microsoft device-code flow,
same "link once, cached after" behavior. Parity row "MSA login" can be PASS
on both tracks once both implement device-code + cache, verified by the
printed-code-format test in CI and a manual link on a real account outside CI.
