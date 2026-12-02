# Anti-cheat / anti-bot notes (persistent, reuse every time)

Scope: making this client behave like a vanilla client on servers running GrimAC or Sonar.
Tested locally on Paper 1.21.8 with GrimAC 2.3.75 and Sonar 2.1.53. Add a row for every new flag.
Rule: test only on your own server. Do not use this to get past bot protection on servers you do not run.

| Flag | Cause | Fix | Status here | Source |
|---|---|---|---|---|
| Grim Timer / TickTimer "type=flying" or "type=end" | Since 1.21.2 the client sends tick_end once per tick. More than one flying packet per tick, or a missing/duplicate tick_end, flags. | Send exactly one tick_end per tick, after the movement packet. | Fixed (extra tick_end in forced-move handler removed; tick_end registered after pathfinder plugin) | https://github.com/PrismarineJS/mineflayer/issues/3800 , https://github.com/PrismarineJS/mineflayer/pull/3948 |
| Grim Simulation (offsets about 0.013 up to 0.42) | Mineflayer does not send the full player_input state (forward/back/left/right/jump/sprint) on 1.21.2+, and the rotation used for simulation differs from the yaw/pitch sent in the packet. Grim predicts from player_input and the sent rotation. | Send full player_input on every control change before the movement packet; sync simulated yaw/pitch with the sent packet yaw/pitch; disable sprint. | Partly: player_input sent, sprint off. Yaw sync NOT done yet. Flags fell from about 10 to about 4 per 40 s walk. | https://github.com/PrismarineJS/mineflayer/pull/3949 , https://github.com/PrismarineJS/mineflayer/issues/4234 |
| Grim GroundSpoof "claimed false" | Seen after I changed playerHalfWidth to the float value. | Revert (left opt-in: AFK_FROUND_WIDTH=1). | Fixed by revert | local test |
| Sonar: no client settings / no brand / duplicate brand | Mineflayer sends settings and brand only after login. Sonar wants them in the configuration state, brand once. | Send settings and brand in configuration; drop the later brand write. | Fixed | https://github.com/jonesdevelopment/sonar |
| Sonar: illegal movement packet order (gravity stage) | Sonar teleports the player and expects gravity every tick with the right packet order. Mineflayer does not fall on its first ticks after chunk load. | Open. Needs per-tick vanilla-like motion. See Sonar's own repo for its checks. | Not fixed | https://github.com/jonesdevelopment/sonar |
| Pathfinder jumps / Simulation about .41 on natural terrain | Not a bug: the natural-terrain test world has hills and the bot hops over them. On a superflat world (Paper 1.21.8 + Grim 2.3.75, 4 .move commands, 40 s): 0 jumps, 2 small Simulation flags (about .008 to .010), no kick. Remaining jump-tick mismatch is open. Earlier text: Jump input seen on 90+ ticks in a 40 s walk, vy 0.333, onGround false. | Open. Candidates: target Y not on the floor, A* path through jump nodes. Check pathfinder issues. | Open | https://github.com/PrismarineJS/mineflayer-pathfinder/issues/86 , https://github.com/PrismarineJS/mineflayer-pathfinder/pull/338 |

## Next steps
1. Sync sent yaw/pitch with the yaw used by physics (PR 3949 approach).
2. Find the jump bounce: log pathfinder path nodes and their jump flags.
3. Then Sonar gravity ordering.

## Status 8:48 PM IST 1 Dec 2026
Flat-world result above. Sonar work is paused by the user until he says otherwise.

## Sonar 2.1.53 gravity check, progress (own test server only)
Findings from packet logs (Paper 1.21.8 + Sonar, one bot):
- Mineflayer's physicsTick fires BEFORE it writes that tick's position packet. A tick_end sent from physicsTick therefore goes out before the movement packet of the same tick. Fix: send tick_end in a microtask after physicsTick (movement packet, then tick_end). Needed for Grim too.
- Extra tick_end after the forced position_look made no difference for Sonar and brought back Grim Timer flags. Left opt-in (AFK_FORCED_TICKEND=1).
- After a teleport mineflayer's 1 s keepalive sends a 'position' packet with unchanged coordinates. Vanilla sends plain 'flying' for that. Sonar reports "illegal movement packet order" for it. Fix: turn unchanged 'position' into 'flying'.
- With those three, Sonar's error changed from "illegal movement packet order: 0.0" to "unexpected y motion: -0.0784" on the second gravity tick. First tick dy=0 passes. Not solved: the expected motion of the following ticks. Tried pre-applying vy=-0.0784 at the teleport (AFK_FORCED_VY=1): same error.
- Sonar's own source file was not found by search; only the jar strings. Next: log 8 ticks of dy and packet types and compare with vanilla order (gravity applied before or after the move in 1.21.2+).
Source: local packet logs (AFK_DBG_Y=1), Sonar README https://github.com/jonesdevelopment/sonar

### Sonar gravity, later findings
- prismarine-physics uses Math.fround(0.98) as airdrag, so each fall tick differs from exact double by 1.5e-9. Set gravity=0.08 and airdrag=0.98 exactly on 'login' (bot.physics does not exist right after createBot, and teleports arrive before 'spawn'). Opt-out AFK_DOUBLE_GRAVITY=0.
- Sonar's "unexpected y motion: X" prints our actual dy for that tick. It is still rejected with exact dy -0.0784 on the first position packet after the teleport, so the expected value is something else. Tried: dy sequence [0 as flying, -0.0784], [-0.0784, ...] with float and double constants: all rejected. Open.
- Hypotheses not yet tested: Sonar expects position packets (not flying) for the first ticks; Sonar starts counting from the first position packet and expects y delta of 0 then gravity; the 1.21.7 protocol path (ViaVersion on 1.21.8 server) changes the packet shape.

### Sonar 2.1.53 GravityHandler, read from the plugin jar (own test server)
Method: unzip Sonar.jar, parse GravityHandler.class with python `jawa` (pip) and read the bytecode. Sonar is open source (GPL), this is the same code as its repo.
- Sonar config key `debug-xyz-positions: true` (plugins/Sonar/config.yml) logs every checked movement: `x/y/z ly=<last y>, dy=<delta>, h=<block height>, g=<onGround>, r=<rotation>`. Use it.
- handleMovement: the first checked movement only sets the baseline y (`dynamicSpawnYPosition`). Later ones compute dy = y - lastY. If gravity check is on and the player is not on ground: expected = (previousDeltaY - 0.08) * 0.9800000190734863 (float32 drag, constant 0.98F), tolerance 1e-7. Fail text: "unexpected y motion".
- Zero-delta ticks while still in the air are allowed (movementTick++ and canFall=true) up to maxMovementTick (config max-movement-ticks: 8), then the player must be falling.
- `teleported` flag: movement is only checked after the teleport was accepted. Position+rotation packets, position packets and plain flying packets each go through different branches in handle(). On 1.21.2+ every movement packet needs a client tick end first (Sonar PR #496: https://github.com/jonesdevelopment/sonar/pull/496 ). The extra position_rotation sent for accepting a teleport does not need one.
- Tolerance 1e-7 means the exact float32 drag used by prismarine-physics (Math.fround(0.98)) is what Sonar expects, not the exact double. I set exact doubles earlier; with float drag the dy is within tolerance of the expected value, with exact doubles the difference is 1.5e-9 which also passes. So the drag constant is not the failure.
- Observed on our bot: first checked movement is dy=-0.0784 with ly equal to the teleport y, g=false, and Sonar rejects it. So the previous delta Sonar holds is not 0. Next: print Sonar's own expected value (decompile `failOrShowCaptcha` arguments) or try sending the first in-air packet with dy=0 as a real 'position' packet.

## Sonar 2.1.53 on Paper 1.21.8 (own test server): PASSES

Log: `[Sonar] AfkRx7 has been verified successfully (1.513s!)`, then the bot joins ("joined the game"). Sonar kicks once with "You have successfully passed the verification", the client rejoins after 2 s.

Sonar's stages (from decompiling GravityHandler, ProtocolHandler, VehicleHandler; packet ids from SonarPacketRegistry) and what a vanilla client does:
1. Gravity: first tick as position_look with rotation (zero delta needs rotation), then exact double gravity `(vy-0.08)*0.98`. (`AFK_POS_AS_LOOK`, exact constants on 'login'.)
2. Protocol check: Sonar sends a ping (answered with pong), then a hotbar change with an invalid slot (-1) and then a random valid slot. A vanilla client ignores the invalid slot and echoes the valid slot with a serverbound held_item_slot. Then Sonar swings the player's arm and expects a serverbound arm swing (hand 0). Mineflayer did neither; the old clamp to slot 0 also hid the problem.
3. Vehicle check (boat, then minecart): Sonar spawns a boat at a random high Y and sets the player as passenger. A passenger sends no position packets. Per tick: rotation (look), vehicle_move with the boat falling `vy -= 0.0399999991...` (Sonar compares with tolerance 1e-7 against the float 0.04), steer_boat (boats only), tick_end. After 3 ticks Sonar removes the vehicle; the player must then fall from the boat position (not onGround, y <= boat y), then the same with a minecart.
Mineflayer problems found: (a) physics stops on mount and only restarts after a server teleport; (b) it listens for 'entityGone' on the wrong emitter, so a removed vehicle never dismounts the bot. Both are worked around in src/connection.js (own ride tick at 20 Hz, own after-ride physics steps, manual dismount).

Debug switches: AFK_DBG_W=1 (sent packets and `[RIDE]` lines), AFK_DBG_Y=1 (received packets), AFK_RIDE=0 turns the ride handling off.
Limits: tested only on my own Paper 1.21.8 + Sonar 2.1.53 test server, offline mode, one version. Other Sonar versions and settings (map captcha, vehicle timing) untested.

## Map captcha: human answers, no auto solver

Some servers (Sonar `map-captcha`, tested locally with timing ALWAYS) ask the player to type the text shown on a map.

- The client only renders the map packet to a PNG (src/captcha.js) and shows it in the dashboard with a "Needs a human" banner. A person reads it and types the answer; `POST /api/bots/:id/captcha` sends it as chat. The answer must match `^[A-Za-z0-9]{1,16}$`, so it can never become a command.
- There is deliberately NO automatic captcha reader/solver. Do not add one.
- If the server kicks the bot while a captcha is pending, the bot parks: no reconnect, no retry spam, status `needsHuman: captcha`. Press Start in the dashboard to try again.
- Captchas often have a time limit (Sonar default 30 s), so answer soon after the image appears.
- Use only on your own servers. Do not test against servers you do not own.
