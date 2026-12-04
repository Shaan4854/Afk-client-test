'use strict';

require('./chatfix'); // must come before mineflayer: keeps an unmappable chat type from crashing the worker
const mineflayer  = require('mineflayer');
const mcProtocol  = require('minecraft-protocol');
const { pathfinder, Movements } = require('mineflayer-pathfinder');

const state    = require('./state');
const logger   = require('./logger');
const bus      = require('./bus');
const features = require('./features');
const resourcePack = require('./resourcepack');
const MAX_BLANK_KICKS = Number(process.env.AFK_MAX_BLANK_KICKS) || 5;
const { humanDelay, reconnectDelay, versionAtLeast, extractText, blankKickText } = require('./util');

// ─── Version resolution ──────────────────────────────────────────────────────
// Pings the server before connecting to get its exact Minecraft version.
// This prevents the two most common 1.20+ connection failures:
//   • minecraft:custom_payload — channel-registration packet format mismatch
//   • minecraft:chat_command_signed — signed-command packet format mismatch
// Both are caused by connecting with the wrong protocol version.
//
// Priority: explicit config > server ping > fallback '1.20.4'
async function resolveVersion(host, port, configured, viaProxy, connectHook) {
  // Explicit version in config always wins — but sanitize it first.
  // A user might type "Paper 1.20.4" or "1.20.4 (MC: 1.20.4)" into the prompt.
  if (configured) {
    const match = String(configured).match(/\d+\.\d+(?:\.\d+)?/);
    const clean = match ? match[0] : String(configured);
    logger.log(`[Version] Using configured version: ${clean}`);
    // Like the vanilla client, show up in the server list first: some anti-bot plugins (EpicGuard server-list-check) kick joins that never pinged.
    if (!viaProxy) await new Promise((r) => { const t = setTimeout(r, 3000); try { mcProtocol.ping({ host, port, version: clean, closeTimeout: 3000, ...(connectHook ? { connect: connectHook } : {}) }, () => { clearTimeout(t); r(); }); } catch (e) { clearTimeout(t); r(); } });
    return clean;
  }

  // Ping the server to read its advertised version string.
  try {
    const info = await new Promise((resolve, reject) => {
      mcProtocol.ping({ host, port, closeTimeout: 6000, ...(connectHook ? { connect: connectHook } : {}) }, (err, data) => {
        if (err) reject(err);
        else resolve(data);
      });
    });
    const raw   = info?.version?.name;
    const match = raw && String(raw).match(/\d+\.\d+(?:\.\d+)?/);
    if (match) {
      const detected = match[0];
      logger.log(`[Version] Auto-detected from server ping: ${detected} (server reported: "${raw}")`);
      if (!versionAtLeast(detected, '1.20')) {
        logger.log(`[Version] ⚠  Server is ${detected} — below 1.20. Some features (signed chat, tick_end) won't apply.`);
      }
      return detected;
    }
    logger.log(`[Version] Ping returned no usable version string ("${raw}") — using fallback.`);
  } catch (e) {
    logger.log(`[Version] Server ping failed (${e.message}) — using fallback 1.20.4.`);
  }

  return '1.20.4'; // safe default for 1.20+ servers
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

// Routes chat through the currently-live bot only. A chat queued via
// setTimeout (the delayed login/register/verify replies below) can fire
// after the connection has already dropped; checking against state.getBot()
// here means that just fails quietly instead of throwing on a dead socket.
function safeChat(msg) {
  const bot = state.getBot();
  if (!bot) return false;
  try { bot.chat(msg); return true; }
  catch (e) { logger.log(`[!] Chat send failed: ${e.message}`); return false; }
}

// Sends the per-bot join command (e.g. "/server survival") once per connection,
// after login (or straight away when no password is set).
function sendJoinCommand() {
  const jc = String(state.getConfig().joinCommand || '').trim();
  if (!jc || state.flags.joinSent) return;
  state.flags.joinSent = true;
  setTimeout(() => { if (safeChat(jc)) logger.log(`[Join] Sent: ${jc}`); }, humanDelay(2500, 4000));
}

// ─── Main connect loop ───────────────────────────────────────────────────────
async function connect() {
  const CONFIG = { ...state.getConfig() };
  // A server's `transfer` packet (1.20.5+) sends us to another host:port once, keeping our cookies, like the vanilla client.
  if (state.transferTarget) { const t = state.transferTarget; state.transferTarget = null; logger.log(`[Transfer] Connecting to the host the server handed us over to: ${t.host}:${t.port}`); CONFIG.host = t.host; CONFIG.port = t.port; }
  // Like the vanilla client: a host with no explicit port (25565) may publish a _minecraft._tcp SRV record
  // that points to the real host:port. Without this, servers like play.bananamc.fun get ECONNREFUSED on 25565.
  let srvTarget = null;
  if (Number(CONFIG.port) === 25565 && CONFIG.host && !/^[\d.]+$/.test(CONFIG.host) && !CONFIG.proxy) {
    try {
      const recs = await require('./srv').resolveMcSrv(CONFIG.host);
      if (recs && recs.length) { const r = recs[0]; logger.log(`[DNS] SRV record: ${CONFIG.host} -> ${r.name}:${r.port}`); srvTarget = { host: r.name, port: r.port }; }
    } catch (e) { /* no SRV record (ENODATA/ENOTFOUND) or no DNS: keep host:25565 */ }
  }

  // Resolve the version before opening any socket — this is what prevents the
  // custom_payload and chat_command_signed decode errors on the server side.
  // Ping with the typed host in the handshake (proxies route on it) even when the socket itself uses the SRV backend -
  // the real connection below does the same via connectVia. Pinging the backend by its own name can answer for the wrong vhost or not at all.
  const version = await resolveVersion(CONFIG.host, CONFIG.port, (CONFIG.versionAuto && state.flags.versionOverride) || CONFIG.version, !!CONFIG.proxy, srvTarget ? require('./srv').connectVia(srvTarget.host, srvTarget.port) : null);

  if (CONFIG.proxy) logger.log('[Proxy] Routing this bot through ' + require('./proxy').mask(require('./proxy').parse(CONFIG.proxy)));
  logger.log(`[*] Connecting to ${srvTarget ? srvTarget.host + ':' + srvTarget.port + ' (via SRV of ' + CONFIG.host + ')' : CONFIG.host + ':' + CONFIG.port} as '${CONFIG.username}' (${CONFIG.auth}) · MC ${version}...`);
  bus.emit('status', { connected: false, reconnecting: true, attempt: state.getReconnectAttempts(), ...state.publicConfig() });

  const bot = mineflayer.createBot({
    host:                 CONFIG.host,
    port:                 CONFIG.port,
    username:             CONFIG.username,
    version:              version,        // always a real version string now
    auth:                 CONFIG.auth,
    // Microsoft device-code login: the code + link show up in the bot log and the
    // status payload (dashboard). Tokens are cached per account so it is one-time.
    ...(CONFIG.auth === 'microsoft' ? {
      profilesFolder: require('path').join(process.env.AFK_DATA || require('os').tmpdir(), 'msa-profiles', String(CONFIG.username || 'default').replace(/[^a-zA-Z0-9_.@-]/g, '_')),
      onMsaCode: (data) => {
        const uri = data.verification_uri || 'https://www.microsoft.com/link';
        logger.log(`[MSA] Open ${uri} and enter code ${data.user_code} (expires in ${data.expires_in || 900}s)`);
        bus.emit('status', { msa: { code: data.user_code, uri, expiresAt: Date.now() + (data.expires_in || 900) * 1000 } });
      },
    } : {}),
    ...(srvTarget ? { connect: require('./srv').connectVia(srvTarget.host, srvTarget.port) } : {}),
    ...(CONFIG.proxy ? { connect: require('./proxy').connectHook(require('./proxy').parse(CONFIG.proxy), CONFIG.host, CONFIG.port, (e) => logger.log('[Proxy] ' + e.message)) } : {}),
    checkTimeoutInterval: 30000,
    physicsEnabled:       true,
    maxCatchupTicks:      1, // never burst-replay missed ticks (event-loop stalls from pathfinding otherwise trip Grim's Timer check)
    hideErrors:           true,  // no per-packet stack traces on stderr; undecodable packets are summarised by the 'error' handler below
  });

  // Always on, cheap: the last 14 packets (names only, no payload) with the protocol state, printed when the server kicks us, so a "closed on us" case can be diagnosed from the log.
  // This wraps c.write FIRST (innermost), so it records only what actually went on the wire: packets a later wrapper drops (a duplicate settings, a held movement packet) never show up as sent.
  { const c = bot._client, ring = [], t0 = Date.now(); bot._pktRing = ring;
    const add = (dir, n) => { if (/^(position|position_look|look|flying|keep_alive|tick_end|arm_animation|entity_|update_|map_chunk|chunk|light|unload|rel_entity|spawn_entity|sound|world_)/.test(n)) return; ring.push(`${((Date.now() - t0) / 1000).toFixed(1)}s ${dir}${n}[${c.state}]`); if (ring.length > 14) ring.shift(); };
    try { const w0 = c.write.bind(c); c.write = (n, pl) => { add('>', n); return w0(n, pl); }; } catch {}
    try { c.on('packet', (d, m) => add('<', m.name)); } catch {} }

  // ── configuration-phase client info (Sonar / strict anti-bot). Mineflayer already sends the brand in configuration; sending it twice is itself flagged. ───────────
  // The real 1.20.2+ client sends its client settings during the
  // CONFIGURATION state, before play. Mineflayer only sends them after login
  // (play state), so Sonar reports "didn't send client settings". Send them
  // as soon as the client enters configuration.
  // Mineflayer sends the brand again after login; a second brand packet is
  // flagged as "duplicate client brand", so drop the later one.
  const origWriteChannel = bot._client.writeChannel.bind(bot._client);
  let brandSent = false;
  bot._client.writeChannel = (channel, data) => {
    if (channel === 'minecraft:brand') { if (brandSent) return; brandSent = true; }
    return origWriteChannel(channel, data);
  };
  // A server (Sonar verification) may send an out-of-range held slot; mineflayer asserts and the worker crashes.
  // Server-initiated hotbar change (Sonar's protocol check, also vanilla servers): an out-of-range slot is
  // ignored (as the vanilla client does); a valid one is applied and then echoed with a serverbound
  // held_item_slot, which is what the vanilla client does on its next tick (ensureHasSentCarriedItem).
  bot._client.prependListener('held_item_slot', (p) => {
    if (p && Number.isInteger(p.slot) && p.slot >= 0 && p.slot <= 8) { const slot = p.slot; setImmediate(() => { try { bot._client.write('held_item_slot', { slotId: slot }); } catch {} }); }
    else p.slot = Number.isInteger(bot.quickBarSlot) ? bot.quickBarSlot : 0;
  });
  // Server swings our own arm: the vanilla client answers with a serverbound arm swing for this animation.
  bot._client.on('animation', (p) => { if (p && p.animation === 0 && bot.entity && p.entityId === bot.entity.id) { try { bot._client.write('arm_animation', { hand: 0 }); } catch {} } });
  // Vanilla sends the client information once in configuration and again only when an option changes. Mineflayer also sends it on the play login: drop that identical duplicate.
  { const c = bot._client, wS = c.write.bind(c); let lastSettings = null;
    c.write = (n, p) => { if (n === 'settings') { const k = JSON.stringify(p); if (c.state === 'play' && k === lastSettings) return; lastSettings = k; } return wS(n, p); }; }
  // NOTE: we answer select_known_packs with [] (know nothing, send everything), NOT vanilla's minecraft:core echo:
  // Paper 1.21.4 behind BungeeCord stalls the configuration (one registry_data, then silence until read-timeout) when
  // the client claims to already know core (proven by CI run 47422327958 pkttrace vs the green empty-reply run 47365440325).
  let initialConfigDone = false;
  bot._client.on('state', (newState) => {
    if (newState !== 'configuration') return;
    // Vanilla 1.21.4 sends the brand and client information once, on the first configuration after login. On a
    // reconfiguration (a proxy switch, a post-captcha handover) it sends neither - the proxy replays them to the new
    // backend - and a duplicate brand is itself flagged by strict anti-bots.
    if (initialConfigDone) return;
    initialConfigDone = true;
    try {
      // Same order as the vanilla 1.21 client: the brand first, then the client information, back to back.
      bot._client.writeChannel('minecraft:brand', 'vanilla'); // brand must arrive during configuration
      // Vanilla 1.21.4 defaults (Options.java): language "en_us" (always lower case; mineflayer sends "en_US", which strict locale checks flag), view distance 12, all skin parts, right hand, server listing on, particles all.
      bot.setSettings({ locale: 'en_us', viewDistance: 12, chatFlags: 0, chatColors: true, mainHand: 'right', enableTextFiltering: false, enableServerListing: true, particleStatus: 'all' });
    } catch (e) { logger.log(`[!] Could not send configuration client info: ${e.message}`); }
  });

  state.setBot(bot);
  state.flags.loggedIn = false;
  bot.loadPlugin(pathfinder);
  resourcePack.register(bot);

  // ── tick_end (1.21.2+) ──────────────────────────────────────────────────
  // Since 1.21.2 the real client sends client_tick_end at the end of every
  // tick. GrimAC's TickTimer check uses this to find tick boundaries; without
  // it every position/look packet looks unbounded and gets flagged even at
  // idle. We send it ourselves on servers new enough to expect it.
  let tickEndSupported = false;
  // Login lobbies / limbo servers (AuthMe, LimboFilter, Conduit...) accept the login but may never send the position packet mineflayer waits for,
  // so 'spawn' never fires and the app looked silent. Report "joined (waiting for spawn)" so the user sees the server answered and can type /register or /login.
  { let spawned = false; bot.once('spawn', () => { spawned = true; });
    bot._client.on('login', () => {
      logger.log('[*] Server accepted the login (login packet received).');
      setTimeout(() => { if (!spawned && state.getBot() === bot) { logger.log('[*] In a login lobby / limbo (no spawn packet yet). Follow the server\'s chat instructions; chat from the Console works.'); bus.emit('status', { connected: true, limbo: true, reconnecting: false, username: bot.username }); } }, 6000);
    }); }
  bot._client.on('login', () => { bus.emit('status', { msa: null }); tickEndSupported = versionAtLeast(bot._client.version || bot.version || '0', '1.21.2'); });
  let tickEndWorking   = true;
  let lastInputMask    = -1;

  // ── Grim-friendly movement packets (Gemini review) ───────────────────────
  // Mineflayer never sends player_input (1.21.2+) while walking; Grim uses it to
  // predict movement. Send it on control-state change, before the movement packet.
  {
    // Sonar's gravity check wants the zero-delta tick as position_look, but Grim flags repeated identical looks
    // (AimDuplicateLook), so only do it for 12 s after a login/teleport (Sonar's check window).
    let lastPos = null, lastLook = null, lastTeleportAt = Date.now();
    bot.on('forcedMove', () => { lastTeleportAt = Date.now(); });
    const MOVE_PKTS = new Set(['position', 'position_look', 'look', 'flying']);
    const origWrite = bot._client.write.bind(bot._client);
    // Riding a vehicle (Sonar's boat check, or any server): a vanilla client sends no position packets while a
    // passenger. Per tick it sends the player rotation, then the vehicle's movement, then the paddle state.
    let boat = null;
    const boatMotion = (v) => {
      if (!boat || boat.id !== v.id) boat = { id: v.id, y: v.position.y, vy: 0 };
      boat.vy -= 0.03999999910593033; boat.y += boat.vy; // free fall of an unsupported boat, exact doubles
      return boat;
    };
    // mineflayer's physics loop stops while mounted, so drive the passenger tick ourselves (20 Hz).
    // mineflayer only resumes physics after a server teleport, but the vehicle is removed without one (Sonar's
    // check, boats breaking). While nothing else is ticking after a ride, step the player ourselves, like vanilla.
    // mineflayer listens for 'entityGone' on the wrong emitter, so a removed vehicle never dismounts the bot.
    bot.on('entityGone', (en) => { if (bot.vehicle && en === bot.vehicle) { const v = bot.vehicle; bot.vehicle = null; bot.emit('dismount', v); } });
    let rode = false, lastPhysics = Date.now();
    bot.on('physicsTick', () => { lastPhysics = Date.now(); });
    bot.on('forcedMove', () => { rode = false; });
    const { PlayerState } = require('prismarine-physics');
    bot._client.on('state', (st) => { if (st !== 'play') { boat = null; rode = false; } });
    const afterRideTick = () => {
      if (bot._client.state !== 'play') return;
      try {
        const ps = new PlayerState(bot, bot.controlState);
        bot.physics.simulatePlayer(ps, bot.world).apply(bot);
        const e = bot.entity, deg = (r) => -r * 180 / Math.PI + 180;
        if (process.env.AFK_DBG_W && (afterRideTick.n = (afterRideTick.n || 0) + 1) <= 12) logger.log('[RIDE] after-ride ' + afterRideTick.n + ' y=' + e.position.y + ' g=' + e.onGround + ' t=' + Date.now() % 100000);
        origWrite('position_look', { x: e.position.x, y: e.position.y, z: e.position.z, yaw: deg(e.yaw), pitch: -e.pitch * 180 / Math.PI, flags: { onGround: !!e.onGround, hasHorizontalCollision: false } });
        if (tickEndSupported && tickEndWorking) origWrite('tick_end', {});
      } catch (e) { logger.log('[!] after-ride tick failed: ' + e.message); }
    };
    const rideTick = () => {
      if (bot._client.state !== 'play') return;
      if (!bot.vehicle || !bot.vehicle.position || !bot.entity) {
        boat = null;
        if (rode && bot.entity && Date.now() - lastPhysics > 120) afterRideTick();
        return;
      }
      rode = true;
      const deg = (r) => -r * 180 / Math.PI + 180;
      const v = bot.vehicle, b = boatMotion(v);
      if (process.env.AFK_DBG_W && (b.n = (b.n || 0) + 1) <= 5) logger.log('[RIDE] tick ' + b.n + ' y=' + b.y + ' vy=' + b.vy + ' t=' + Date.now() % 100000);
      try {
        origWrite('look', { yaw: deg(bot.entity.yaw), pitch: -bot.entity.pitch * 180 / Math.PI, flags: { onGround: false, hasHorizontalCollision: false } });
        origWrite('vehicle_move', { x: v.position.x, y: b.y, z: v.position.z, yaw: deg(bot.entity.yaw), pitch: 0, onGround: false });
        if (/boat|raft/.test(String(v.name || ''))) origWrite('steer_boat', { leftPaddle: false, rightPaddle: false });
        // the passenger travels with its vehicle (vanilla), so after the server removes the vehicle the player falls from there
        bot.entity.position.set(v.position.x, b.y - 0.1, v.position.z); bot.entity.velocity.set(0, 0, 0); bot.entity.onGround = false;
        if (tickEndSupported && tickEndWorking) origWrite('tick_end', {});
      } catch (e) { logger.log('[!] ride tick failed: ' + e.message); }
    };
    const rideTimer = setInterval(() => { if (process.env.AFK_RIDE !== '0') rideTick(); }, 50);
    bot._client.once('end', () => clearInterval(rideTimer));
    bot.once('end', () => clearInterval(rideTimer));
    bot._client.write = (name, params) => {
      if (bot.vehicle && MOVE_PKTS.has(name)) return; // vanilla sends no position packets while a passenger
      if (false) {
        const yaw = bot.entity ? bot.entity.yaw : 0, pitch = bot.entity ? bot.entity.pitch : 0;
        const deg = (r) => -r * 180 / Math.PI + 180; // mineflayer radians -> notchian degrees
        const v = bot.vehicle, b = boatMotion(v);
        if (process.env.AFK_DBG_W && b.n === undefined) b.n = 0;
        if (process.env.AFK_DBG_W && b.n++ < 6) logger.log('[RIDE] vehicle_move y=' + b.y + ' vy=' + b.vy);
        try {
          origWrite('look', { yaw: deg(yaw), pitch: -pitch * 180 / Math.PI, flags: { onGround: false, hasHorizontalCollision: false } });
          origWrite('vehicle_move', { x: v.position.x, y: b.y, z: v.position.z, yaw: deg(yaw), pitch: 0, onGround: false });
          origWrite('steer_boat', { leftPaddle: false, rightPaddle: false });
        } catch (e) { logger.log('[!] ride packet failed: ' + e.message); }
        return;
      }
      if (!bot.vehicle) boat = null;
      if (tickEndSupported && MOVE_PKTS.has(name)) {
        const c = bot.controlState || {};
        const inputs = { forward: !!c.forward, backward: !!c.back, left: !!c.left, right: !!c.right, jump: !!c.jump, shift: !!c.sneak, sprint: !!c.sprint };
        const mask = (inputs.forward << 0) | (inputs.backward << 1) | (inputs.left << 2) | (inputs.right << 3) | (inputs.jump << 4) | (inputs.shift << 5) | (inputs.sprint << 6);
        if (mask !== (lastInputMask < 0 ? 0 : lastInputMask)) { // -1 (never pressed / just teleported) means nothing is pressed: do not send an unsolicited all-false input
          lastInputMask = mask;
          try { origWrite('player_input', { inputs }); if (process.env.AFK_DBG_INPUT) logger.log('[DBGIN] ' + mask); } catch (e) { if (process.env.AFK_DBG_INPUT) logger.log('[DBGIN] err ' + e.message); }
        }
      }
      if (process.env.AFK_DBG_Y && !/pong|keep_alive/.test(name)) logger.log('[DBGW] ' + name + (params && params.y !== undefined ? ' y=' + Number(params.y).toFixed(3) : '') + (params && params.teleportId !== undefined ? ' id=' + params.teleportId : '') + (params && params.flags ? ' g=' + params.flags.onGround : ''));
      // Vanilla sends a plain 'flying' packet when the position did not change; mineflayer's 1s keepalive
      // sends 'position' instead (e.g. right after a server teleport). Sonar rejects that as a bad packet order.
      if (name === 'position' && lastPos && params.x === lastPos.x && params.y === lastPos.y && params.z === lastPos.z && process.env.AFK_POS_AS_FLYING !== '0') {
        if (process.env.AFK_POS_AS_LOOK !== '0' && lastLook && Date.now() - lastTeleportAt < 12000) { try { return origWrite('position_look', { ...params, yaw: lastLook.yaw, pitch: lastLook.pitch }); } catch (e) { logger.log('[!] position_look convert failed: ' + e.message); } }
        return origWrite('flying', { onGround: !!(params.flags ? params.flags.onGround : params.onGround), flags: { onGround: !!(params.flags ? params.flags.onGround : params.onGround), hasHorizontalCollision: undefined } });
      }
      if (name === 'position' || name === 'position_look') lastPos = { x: params.x, y: params.y, z: params.z };
      if (name === 'position_look' || name === 'look') lastLook = { yaw: params.yaw, pitch: params.pitch };
      return origWrite(name, params);
    };
  }
  // BungeeCord/Velocity server switch (1.20.2+): the proxy sends start_configuration, we ack, and mineflayer writes `settings` about 1 ms later.
  // A proxy still decoding in the play state reads that packet with the wrong layout and kicks us with a DecoderException ("internal error").
  // So after the ack, hold every packet for a short moment and send them in order. Plain servers are unaffected (it only runs on a re-configuration).
  if (!process.env.AFK_NOHOLD) {
    const c = bot._client, w1 = c.write.bind(c); let held = false, holdTimer = null;
    c.once('end', () => { clearTimeout(holdTimer); holdTimer = null; held = false; });
    const PLAY_ONLY = new Set(['position', 'position_look', 'look', 'flying', 'tick_end', 'arm_animation', 'entity_action', 'held_item_slot', 'abilities', 'steer_vehicle', 'block_dig', 'use_item', 'block_place', 'use_entity', 'chat_command', 'chat_message', 'chat', 'teleport_confirm', 'player_input', 'vehicle_move', 'steer_boat', 'client_command', 'close_window', 'window_click', 'set_creative_slot', 'chat_session_update', 'message_acknowledgement']);
    // Vanilla on a reconfiguration sends ONLY the ack and the replies the server asks for until the server speaks again.
    // So during this short window drop just the two kinds that hurt (settings the proxy already has and would read in the
    // wrong state, and physics movement), and let every configuration reply through at once. Queueing replies for a timer
    // loses them: by the time a timer flushes, the client is back in play and the reply serializes wrong or never lands -
    // the proxy waits for finish_configuration, the reconfiguration never completes, and it blank-kicks us.
    c.write = (n, p) => {
      // Mineflayer's physics tick keeps writing play packets (tick_end is an empty one) while a proxy has put us back in the configuration state.
      // On the wire they carry id 0x00 with no body, which BungeeCord reads as client_information and kicks us. Play-only packets are dropped until we are back in play.
      if (c.state === 'configuration' && PLAY_ONLY.has(n)) return;
      // The hold protects only the window between our ack and the proxy's decoder flip. Once the server finished the
      // reconfiguration we are back in play and everything (a teleport confirm above all) must flow again at once.
      if (held && c.state !== 'play' && (PLAY_ONLY.has(n) || n === 'settings')) return; // the proxy already has our client settings from the first join and replays them to the new backend
      const r = w1(n, p);
      if (n === 'configuration_acknowledged') { const ms = process.env.AFK_HOLD_MS !== undefined ? +process.env.AFK_HOLD_MS : 400; if (ms > 0) { held = true; clearTimeout(holdTimer); holdTimer = setTimeout(() => { held = false; holdTimer = null; }, ms); holdTimer.unref?.(); } }
      return r;
    };
  }
  // 1.20.5+ cookies. Vanilla answers a server's cookie_request with the stored value (or "none") and keeps cookies the server stores. Servers use them to remember that a client passed a
  // captcha / verification, then kick (often with a blank message) a rejoin that cannot present the cookie. mineflayer ignores these packets, so we implement them here.
  { const c = bot._client; const CK = require('./cookies'), ckId = state.getConfig().botId, ckHost = state.getConfig().host + ':' + state.getConfig().port; const jar = state.cookieJar || (state.cookieJar = CK.load(ckId, ckHost));
    // Vanilla resource locations: a key with no namespace means minecraft:. A server that stores "verified" and later
    // asks for "minecraft:verified" (or the other way round) must get the cookie, or the verified rejoin looks cookie-less and is kicked.
    const norm = (k) => { k = String(k || ''); return k.includes(':') ? k : 'minecraft:' + k; };
    c.on('cookie_request', (p) => { try { const v = jar.get(norm(p.cookie)); logger.log(`[Cookie] Server asked for "${p.cookie}" (${c.state}): ${v ? 'sent ' + v.length + ' bytes' : 'none stored'}`); c.write('cookie_response', { key: p.cookie, value: v }); } catch (e) { logger.log('[Cookie] reply failed: ' + e.message); } });
    c.on('store_cookie', (p) => { try { jar.set(norm(p.key), Buffer.from(p.value)); CK.save(ckId, ckHost, jar); logger.log(`[Cookie] Server stored "${p.key}" (${p.value.length} bytes)`); } catch {} });
    c.on('transfer', (p) => { logger.log(`[Transfer] Server transfers us to ${p.host}:${p.port}`); state.transferTarget = { host: p.host, port: p.port }; try { c.end('transfer'); } catch {} }); }
  // Debug only (AFK_PKTTRACE=1): log every packet sent and the config/respawn/teleport packets received, with the client state, to find protocol-order bugs against a proxy.
  if (process.env.AFK_PKTTRACE === '1') {
    const c = bot._client, w0 = c.write.bind(c);
    c.write = (n, p) => { if (!/^(position|position_look|look|flying|keep_alive|tick_end|arm_animation)$/.test(n)) require('fs').appendFileSync('/tmp/pkttrace.log', `${Date.now()} > ${n} (state ${c.state})\n`); return w0(n, p); };
    try { c.serializer.on('data', (b) => { if (c.state !== 'play') require('fs').appendFileSync('/tmp/pkttrace.log', `${Date.now()} RAW[${c.state}] ${Buffer.from(b).toString('hex').slice(0, 120)}\n`); }); } catch {}
    try { const s = c.socket, sw = s.write.bind(s); s.write = (b, ...r) => { try { if (Buffer.isBuffer(b) && b.length < 200) require('fs').appendFileSync('/tmp/pkttrace.log', `${Date.now()} SOCK ${c.state} ${b.toString('hex')}\n`); } catch {} return sw(b, ...r); }; } catch {}
    c.on('packet', (d, m) => { if (/configuration|respawn|login|teleport|position|finish|reconfig|transfer|disconnect|resource|known_packs|registry|tags|ping/.test(m.name) && !/^(entity_|update_)/.test(m.name)) require('fs').appendFileSync('/tmp/pkttrace.log', `${Date.now()} < ${m.name} (state ${m.state})\n`); });
  }
  if (process.env.AFK_FROUND_WIDTH === '1') bot.once('spawn', () => { try { bot.physics.playerHalfWidth = Math.fround(0.6) / 2; } catch {} });
  // Sonar expects exact double fall motion (vy = (vy - 0.08) * 0.98); prismarine-physics uses a float32 airdrag, which makes dy off by 1.5e-9 and fails Sonar.
  if (process.env.AFK_DOUBLE_GRAVITY !== '0') bot._client.on('login', () => { try { bot.physics.gravity = 0.08; bot.physics.airdrag = 0.98; } catch {} });
  bot.on('forcedMove', () => { lastInputMask = -1; if (process.env.AFK_FORCED_VY === '1' && bot.entity && bot.entity.velocity.y === 0) bot.entity.velocity.y = -0.0784; if (process.env.AFK_FORCED_TICKEND === '1' && tickEndSupported && tickEndWorking) { try { bot._client.write('tick_end', {}); } catch {} } });
  if (process.env.AFK_DBG_Y) { for (const ev of ['disconnect', 'kick_disconnect', 'end', 'error']) bot._client.on(ev, (p) => logger.log('[DBGD] ' + ev + ' ' + JSON.stringify(p && p.reason !== undefined ? p.reason : (p && p.message) || p).slice(0, 300))); }
  if (process.env.AFK_DBG_W) { bot.on('entityAttach', (e, v) => logger.log('[RIDE] attach ' + e.id + ' -> ' + (v && v.id) + ' me=' + (bot.entity && bot.entity.id))); bot.on('dismount', () => logger.log('[RIDE] dismount t=' + Date.now() % 100000 + ' pos=' + bot.entity.position)); bot._client.on('keep_alive', () => logger.log('[RIDE] keep_alive in t=' + Date.now() % 100000)); bot.on('mount', () => logger.log('[RIDE] mount vehicle=' + (bot.vehicle && bot.vehicle.id))); let pt = 0; bot.on('physicsTick', () => { if (pt++ % 5 === 0 || bot.vehicle === null) logger.log('[RIDE] physicsTick #' + pt + ' vehicle=' + !!bot.vehicle); }); }
  if (process.env.AFK_DBG_W) { const w0 = bot._client.write.bind(bot._client); bot._client.write = (n, p) => { if (!/^(position|position_look|look|flying|tick_end|player_input)$/.test(n)) logger.log('[SEND] ' + n + ' ' + JSON.stringify(p).slice(0, 100)); return w0(n, p); }; }
  if (process.env.AFK_DBG_Y) bot._client.on('raw', (buf, meta) => { if (meta.state === 'play' && buf.length < 90 && !/chunk|light|keep_alive|ping|update_time|map_chunk|login|difficulty|tags|registry|recipe|declare|abilities|spawn_position|update_view|player_info|window_items|set_slot|experience/.test(meta.name)) logger.log('[RAW] ' + meta.name + ' ' + buf.toString('hex')); });
  if (process.env.AFK_DBG_Y) bot._client.on('packet', (d, meta) => { if (meta.state === 'play' && !/chunk|light|keep_alive|ping|update_time|entity_velocity/.test(meta.name)) logger.log('[DBGI] ' + meta.name + ' ' + JSON.stringify(d).slice(0, 160)); });
  if (process.env.AFK_DBG_Y) { let n = 0; bot.on('physicsTick', () => { if (n++ < 60) logger.log('[DBGY] tick ' + n + ' y=' + bot.entity.position.y.toPrecision(17) + ' vy=' + bot.entity.velocity.y.toFixed(4) + ' g=' + bot.entity.onGround); }); bot._client.on('position', (p) => logger.log('[DBGY] server teleport ' + JSON.stringify({ x: p.x, y: p.y, z: p.z, flags: p.flags }))); bot._client.on('map_chunk', (c) => logger.log('[DBGY] chunk ' + c.x + ',' + c.z)); }
  // Simulated yaw must equal the yaw sent in the packet (mineflayer PR #3949): no slewing.
  if (process.env.AFK_YAW_SLEW !== '1') bot.once('spawn', () => { try { bot.physics.yawSpeed = 1e4; bot.physics.pitchSpeed = 1e4; } catch {} });
  if (process.env.AFK_DBG_INPUT) bot.on('physicsTick', () => { if (bot.controlState.jump) logger.log('[DBGJ] sp=' + bot.controlState.sprint + ' f=' + bot.controlState.forward + ' below=' + (bot.blockAt(bot.entity.position.offset(0,-0.5,0))||{}).name + ' ahead=' + (bot.blockAt(bot.entity.position.offset(0,0,0))||{}).name + ' pf=' + bot.pathfinder.isMoving() + ' y=' + bot.entity.position.y.toFixed(3) + ' g=' + bot.entity.onGround + ' vy=' + bot.entity.velocity.y.toFixed(3)); });
  // tick_end registered AFTER the pathfinder plugin so it is sent last in the tick.
  bot.on('physicsTick', () => {
    if (!tickEndSupported || !tickEndWorking) return;
    // physicsTick fires BEFORE mineflayer writes this tick's movement packet (same sync function),
    // so defer to a microtask: order becomes movement packet, then tick_end, like a vanilla client.
    queueMicrotask(() => { try { bot._client.write('tick_end', {}); }
    catch (e) { tickEndWorking = false; logger.log(`[!] client_tick_end packet rejected (${e.message}) - disabling for this connection.`); } });
  });

  // ── forcedMove (Sonar verification) ─────────────────────────────────────
  // Tracks roughly where the bot was as of the last completed tick, purely
  // so the handler below can tell a real verification teleport (large jump)
  // apart from an ordinary in-combat position correction (knockback range —
  // a few blocks even with Knockback II). Confirmed via testing: every hit
  // taken was firing this exact event, and treating it the same as a real
  // teleport (freeze physics, clear controls, stop pathfinder) was eating
  // the bot's knockback on every single hit.
  let lastKnownPos = null;
  bot.on('physicsTick', () => {
    if (bot.entity) lastKnownPos = bot.entity.position.clone();
  });

  const VERIFICATION_JUMP_THRESHOLD = 8; // blocks — well above max plausible knockback, well below a real teleport

  // ── TEMP DEBUG: confirm whether the server sends the bot a velocity ─────
  // packet at all when hit. Remove once we know which side the knockback
  // problem is actually on.
  bot._client.on('entity_velocity', (packet) => {
    if (bot.entity && packet.entityId === bot.entity.id) {
      logger.log(`[Debug] Self velocity packet received: x=${packet.velocity.x} y=${packet.velocity.y} z=${packet.velocity.z}`);
    }
  });

  bot.on('forcedMove', () => {
    const newPos = bot.entity?.position;
    const jumpDistance = (lastKnownPos && newPos) ? lastKnownPos.distanceTo(newPos) : Infinity;

    if (!state.flags.verifying) {
      // Only a large jump *starts* a verification window. A small one (e.g.
      // a knockback-induced correction while just standing around) is left
      // alone entirely — no log, no physics freeze — so physics/knockback
      // plays out naturally instead of being treated as anti-cheat noise.
      if (jumpDistance < VERIFICATION_JUMP_THRESHOLD) return;

      state.flags.verifying = true;
      logger.log('[Sonar] Teleported — letting physics settle...');
      bot.pathfinder.stop();
      ['forward','back','left','right','jump','sprint','sneak'].forEach(k => bot.setControlState(k, false));
      // Disable physics for ~2 ticks only (not the whole verify window) so
      // gravity/knockback still work. Closes the gap where mineflayer's local
      // state is behind the server's chunk data right after a teleport.
      if (process.env.AFK_FREEZE_PHYSICS === '1') bot.physicsEnabled = false; // off by default: Sonar needs gravity ticks right after the teleport
      clearTimeout(state.handles.physicsResumeTimeout);
      state.handles.physicsResumeTimeout = setTimeout(() => {
        bot.physicsEnabled = true;
        state.handles.physicsResumeTimeout = null;
      }, 150);
    }
    // Once a verification window is already open, any further forcedMove —
    // regardless of size — extends it. Debounced into one timer instead of
    // stacking one per event.
    clearTimeout(state.handles.verifyTimeout);
    state.handles.verifyTimeout = setTimeout(() => {
      state.flags.verifying = false;
      state.handles.verifyTimeout = null;
      logger.log('[Sonar] Verification window passed — resuming.');
      // The 1.5-3 s start after login is skipped while verifying; without this anti-AFK/camera never started on servers that teleport on join.
      if (state.getBot() && !(state.flags.captchaPrompt && !state.flags.sonarPassed)) { features.startAntiAfk(); features.startCamera(); }
    }, humanDelay(2500, 4500));
  });

  // ── Map captcha: show to a human, never answer automatically (see src/captcha.js) ──
  const maps = new (require('./captcha').MapStore)();
  let lastMapId = null;
  const showCaptcha = () => {
    if (lastMapId === null || !state.flags.captchaPrompt) return;
    const img = maps.render(lastMapId);
    if (!img) return;
    bus.emit('status', { needsHuman: 'captcha', captcha: { png: img.toString('base64'), at: Date.now() } });
  };
  const connectedAt = Date.now();
  bot._client.on('map', (p) => {
    const id = maps.update(p); if (id === null) return; lastMapId = id;
    // A map image right after joining is almost always a captcha (LimboFilter, Sonar, AntiBot): show it even if the chat text was not recognised.
    if (!state.flags.captchaPrompt && Date.now() - connectedAt < 90000) { state.flags.captchaPrompt = true; logger.log('[Human] The server sent a map image right after joining: treating it as a captcha. Read it in the app and type the answer. The bot does not solve it itself.'); }
    showCaptcha();
  });

  // ── Chat / auth ──────────────────────────────────────────────────────────
  bot.on('message', (jsonMsg) => {
    const raw  = jsonMsg.toString();
    const motd = typeof jsonMsg.toMotd === 'function' ? jsonMsg.toMotd() : raw;
    const text = raw.toLowerCase();
    logger.logChat(raw, motd, require('./chatcomp').toComp(jsonMsg));

    if (require('./captcha').isPlayerChat(raw)) return; // player chat "<name> msg" (NOT "LimboFilter >> ..." server notices)
    // The server said the human's answer was right: stop asking in the app (the bot may already be spawned, so the usual "joined" status never comes).
    const capPass = /(captcha (passed|solved|completed|accepted)|successfully verified|you (have been|are|were) verified|verification (complete|done|passed)|passed the (check|verification|captcha)|answer (is )?correct)/.test(text) && !/(wrong|incorrect|invalid|failed|not (correct|passed|verified)|try again|type|enter|solve\b)/.test(text);
    if (state.flags.captchaPrompt && capPass) {
      state.flags.captchaPrompt = false; state.flags.sonarPassed = true; logger.log('[Human] The server accepted the captcha answer.'); bus.emit('status', { needsHuman: null, captcha: null }); bus.emit('event', { name: 'captcha-passed', text: 'Captcha accepted' });
    }
    if (require('./captcha').looksLikeCaptcha(text) && !state.flags.captchaPrompt && !capPass) { state.flags.captchaPrompt = true; logger.log('[Human] The server asks for a captcha. Open the dashboard, read the image and type the answer. The bot does not solve it itself.'); showCaptcha(); bus.emit('status', { needsHuman: 'captcha' }); bus.emit('event', { name: 'captcha', text: 'Needs a human: the server wants a captcha. Open the dashboard and type the answer.' }); }

    const cfg = state.getConfig();

    if (cfg.password && !state.flags.loggedIn && !state.flags.loginSent &&
        text.includes('/login') && (text.includes('log in') || text.includes('login') || text.includes('please'))) {
      state.flags.loginSent = true;
      setTimeout(() => { safeChat(`/login ${cfg.password}`); logger.log('[Auth] Sent: /login ***'); }, humanDelay(600, 1200));
      return;
    }
    if (cfg.password && !state.flags.loggedIn && !state.flags.loginSent &&
        text.includes('/register') && (text.includes('register') || text.includes('please'))) {
      state.flags.loginSent = true;
      setTimeout(() => { safeChat(`/register ${cfg.password} ${cfg.password}`); logger.log('[Auth] Sent: /register ***'); }, humanDelay(600, 1200));
      return;
    }
    if (!state.flags.loggedIn && (text.includes('logged in') || text.includes('welcome back') ||
        text.includes('successfully') || text.includes('authenticated'))) {
      state.flags.loggedIn = true;
      logger.log('[Auth] Logged in successfully.');
      sendJoinCommand();
      bus.emit('toggles', state.getToggles());
      return;
    }
    const verifyMatch = raw.match(/\/verify\s+([A-Za-z0-9_-]{3,32})/);
    if (verifyMatch) {
      setTimeout(() => { safeChat(`/verify ${verifyMatch[1]}`); logger.log(`[Sonar] Sent: /verify ${verifyMatch[1]}`); }, humanDelay(800, 1400));
      return;
    }
    if (text.includes('/verify') && (text.includes('type') || text.includes('enter') || text.includes('run'))) {
      setTimeout(() => { safeChat('/verify'); logger.log('[Sonar] Sent: /verify'); }, humanDelay(900, 1600));
    }
  });

  // ── Spawn ────────────────────────────────────────────────────────────────
  require('./inventory').attach(bot);
  require('./guijoin').attach(bot, state.getConfig().guiJoin);
  require('./spam').attach(bot, state.getConfig().spam);
  require('./macros').attach(bot, state.getConfig().macros);
  require('./viewer').attach(bot, state.getConfig().viewer);
  bot.once('spawn', () => {
    state.flags.blankKickStreak = 0; bus.emit('event', { name: 'joined', text: 'Joined the server as ' + bot.username });
    // Vanilla 1.21.4 tells the server the world is loaded right after the (re)spawn. Limbo servers never spawn us, so this never fires there - as vanilla.
    try { bot._client.write('player_loaded', {}); } catch {}
    // Stop conditions (per bot, set in the dashboard): log out and do NOT reconnect.
    const stopCfg = state.getConfig().stop || {};
    const stopNow = (why) => {
      if (state.flags.stopped) return;
      state.flags.stopped = true;
      logger.log('[Stop] ' + why + ' - logging out.');
      bus.emit('event', { name: 'stopped', text: 'Stop condition: ' + why + '. Logged out, will not reconnect.' });
      try { bot.quit(); } catch {}
    };
    if (stopCfg.onHit) { let hp = null; bot.on('health', () => { if (hp !== null && bot.health < hp) stopNow('took damage (health ' + hp + ' -> ' + bot.health + ')'); hp = bot.health; }); }
    if (stopCfg.onPlayer) bot.on('entitySpawn', (e) => { if (e && e.type === 'player' && e.username !== bot.username && e !== bot.entity) stopNow('player ' + (e.username || 'unknown') + ' appeared nearby'); });
    state.resetReconnectAttempts();
    state.flags.loginSent = false;
    state.flags.eating    = false;

    // Re-check against negotiated version (bot.version is what the server
    // confirmed, which may differ slightly from what we requested).
    tickEndSupported = versionAtLeast(bot.version, '1.21.2');
    logger.log(`[*] Spawned as ${bot.username} · negotiated MC ${bot.version}${tickEndSupported ? ' · tick_end enabled' : ''}`);

    // Region-protected server safe defaults: never dig/place, GoalNear
    // so a protected block as a destination doesn't stall pathfinding.
    const movements = new Movements(bot);
    movements.canDig           = false;
    movements.allow1by1towers  = false;
    movements.allowSprinting   = process.env.AFK_SPRINT === '1';
    movements.allowParkour     = false;
    movements.scafoldingBlocks = [];
    bot.pathfinder.setMovements(movements);
    bot.pathfinder.tickTimeout = 10;
    // Default is unlimited (-1): with digging/towers off above, getting
    // around an obstacle means a real detour (not a shortcut through it),
    // and A* will fully explore every possible detour before picking one —
    // that's the actual cost driver, not per-tick compute speed. Capping
    // this stops it considering routes much longer than the direct
    // distance. Goals that genuinely need a longer detour still work, just
    // slower to resolve; past this radius, [Move] reports noPath instead
    // of hanging silently.
    bot.pathfinder.searchRadius = 32;

    bus.emit('status', { needsHuman: null, captcha: null, connected: true, reconnecting: false, username: bot.username, version: bot.version, ...state.publicConfig() });
    if (!state.getConfig().password) { state.flags.loggedIn = true; sendJoinCommand(); }

    setTimeout(() => {
      if (!state.flags.verifying) { features.startAntiAfk(); features.startCamera(); }
    }, humanDelay(1500, 3000));

    clearInterval(state.getStatsInterval());
    state.setStatsInterval(setInterval(() => {
      const stats = state.liveStats();
      if (stats) bus.emit('stats', stats);
    }, 2000));
  });

  bot.on('health', () => features.maybeAutoEat());

  bot.on('death', () => {
    logger.log('[!] Bot died.');
    if (state.flags.autoRespawnEnabled) {
      setTimeout(() => {
        const liveBot = state.getBot();
        if (liveBot) { liveBot.respawn(); logger.log('[*] Auto-respawned.'); }
      }, humanDelay(800, 2500));
    }
  });

  bot.on('kicked', (reason) => {
    let readable;
    try {
      const parsed = typeof reason === 'string' ? JSON.parse(reason) : reason;
      readable = extractText(parsed) || String(reason);
    } catch {
      readable = String(reason);
    }
    if (!String(readable).trim() || readable === '[object Object]') { readable = blankKickText(reason, bot._client && bot._client.state); state.flags.blankKickStreak = (state.flags.blankKickStreak || 0) + 1; /* reset on spawn */ }
    logger.log(`[!] Kicked: ${readable}`);
    try { const ago = state.flags.humanAnsweredAt ? Math.round((Date.now() - state.flags.humanAnsweredAt) / 1000) : null; logger.log(`[Trace] phase=${bot._client && bot._client.state}; last packets: ${(bot._pktRing || []).join(' ')}` + (ago !== null ? `; a human typed a captcha answer ${ago} s before this kick` : '')); } catch {}
    // Any anti-bot plugin (LimboFilter, AntiBot, Sonar, ...): a kick that talks about a captcha / bot filter means a human must answer, so park instead of looping.
    if (require('./captcha').looksLikeCaptcha(readable) && !/success|passed|verified/i.test(readable)) state.flags.captchaPrompt = true;
    // "Successfully passed the check, please rejoin" (LimboFilter, Sonar, AntiBot...): the captcha is DONE, so do not park. Clear the prompt and rejoin in 2 s.
    if (/(successfully|you (have )?passed|passed the|verified|verification (complete|passed))/i.test(readable) && /(rejoin|re-join|reconnect|join again|join the server again|log in again)/i.test(readable) && !/(not|failed|wrong|incorrect)\s+(passed|verified)/i.test(readable)) {
      state.flags.captchaPrompt = false; state.flags.sonarPassed = true; logger.log('[Human] The server says the check is passed and asks us to rejoin. Rejoining.'); bus.emit('status', { needsHuman: null, captcha: null });
    }
    // A proxy (Velocity/Bungee) answers our version ping with the version we ask for, so "auto" picks the newest. When the backend behind it is older it kicks with
    // "Outdated server! I'm still on 1.21.4": on an auto bot, rejoin with exactly that version instead of looping on the wrong one.
    { const mv = /Outdated server! I'?m still on (1\.\d+(?:\.\d+)?)/i.exec(readable) || /Outdated client! Please use (1\.\d+(?:\.\d+)?)/i.exec(readable);
      if (mv && state.getConfig().versionAuto && require('minecraft-protocol').supportedVersions.includes(mv[1]) && state.flags.versionOverride !== mv[1]) { state.flags.versionOverride = mv[1]; state.flags.sonarPassed = true; logger.log(`[Version] The server (behind a proxy) wants ${mv[1]}. Rejoining with that version.`); } }
    bus.emit('event', { name: 'kick', text: 'Kicked: ' + readable.slice(0, 300) });
    const lower = readable.toLowerCase();
    if (lower.includes('internal error')) {
      // BungeeCord server switch — the proxy kicks with "internal error" when
      // transferring to a sub-server because Mineflayer doesn't implement the
      // mid-session re-login sequence. Reconnecting immediately causes BungeeCord
      // to redirect the bot to the sub-server it was switching to.
      logger.log('[Bungee] Server transfer detected — reconnecting to sub-server...');
      return; // let the 'end' handler reconnect normally
    }
    if (lower.includes('successfully passed the verification')) { state.flags.sonarPassed = true; logger.log('[Sonar] ✓ Verification passed - rejoining.'); }
    else if (lower.includes('bot verification')) logger.log('[Sonar] ⚠  Failed: gravity/main check');
    else if (lower.includes('too many'))    logger.log('[Sonar] ⚠  Failed: reconnect rate-limit — backing off');
    else if (lower.includes('captcha'))     logger.log('[Sonar] ⚠  Failed: CAPTCHA (map-image)');
    else if (lower.includes('resource pack')) logger.log('[ResourcePack] ⚠  Kicked over the resource pack — see [ResourcePack] lines above for what was offered.');
  });

  bot.on('end', (reason) => {
    try {
      features.stopAntiAfk();
      features.stopCamera();
    } catch (e) {
      logger.log(`[!] Error during disconnect cleanup: ${e.message}`);
    }
    state.handles.swingTick = null;

    clearTimeout(state.handles.verifyTimeout);        state.handles.verifyTimeout = null;
    clearTimeout(state.handles.physicsResumeTimeout); state.handles.physicsResumeTimeout = null;
    clearInterval(state.getStatsInterval());
    bot.removeAllListeners();
    // mineflayer/minecraft-protocol can emit a second late 'error' after 'end'
    // (confirmed by testing against a refused port). Keep one quiet listener
    // to absorb it rather than letting Node treat it as an uncaught exception.
    bot.on('error', (err) => logger.rawLog(`[!] (post-disconnect) ${err.message}`));
    state.setBot(null);
    const captchaWaiting = state.flags.captchaPrompt && !state.flags.sonarPassed;
    const blankStreak = state.flags.blankKickStreak || 0;
    state.resetConnectionFlags(); state.flags.blankKickStreak = blankStreak;

    if (captchaWaiting) {
      logger.log('[Human] Parked: the server wanted a captcha and the connection ended. Not retrying (no spam). Press Start in the dashboard when you are ready to answer it.');
      bus.emit('status', { connected: false, reconnecting: false, needsHuman: 'captcha' });
      bus.emit('event', { name: 'parked', text: 'Parked after a captcha kick. Not retrying until you press Start.' });
      return;
    }
    if (blankStreak >= MAX_BLANK_KICKS) {
      logger.log(`[Refused] The server closed the connection with a blank message ${blankStreak} times in a row before the bot got into the world. It refuses this network or client. Not retrying (no spam). Press Retry to try once more.`);
      bus.emit('status', { connected: false, reconnecting: false, needsHuman: 'refused' });
      bus.emit('event', { name: 'parked', text: 'Server refuses this network (blank kick x' + blankStreak + '). Press Retry to try again.' });
      return;
    }
    if (state.flags.stopped) { logger.log('[Stop] Stopped by a stop condition. Not reconnecting. Press Start in the dashboard to bring it back.'); bus.emit('status', { connected: false, reconnecting: false, needsHuman: 'stopped' }); return; }
    const passed  = state.flags.sonarPassed; state.flags.sonarPassed = false;
    const attempt = passed ? 0 : state.incrementReconnectAttempts();
    const delay   = state.transferTarget ? 1500 : passed ? 2000 : reconnectDelay(attempt);
    logger.log(`[!] Disconnected: ${reason} (attempt #${attempt}) — reconnecting in ${(delay / 1000).toFixed(1)} s...`);
    bus.emit('status', { connected: false, reconnecting: true, attempt, nextRetry: (delay / 1000).toFixed(1), ...state.publicConfig() });
    setTimeout(connect, delay);
  });

  // Packets our protocol library cannot decode (e.g. world_particles on some 1.21.11 servers) are skipped by the library. Log them once with a running count instead of flooding the console, the log and the CPU.
  { let skipped = 0; const seen = new Set();
    bot.on('error', (err) => {
      const m = String(err && err.message || err);
      if (/PartialReadError|Parse error|Chunk size is|Read error for/.test(m) || (err && err.name === 'PartialReadError')) {
        skipped++; const key = (m.match(/for ([a-z_.]+)/) || [])[1] || 'a packet';
        if (!seen.has(key)) { seen.add(key); logger.log(`[Protocol] Could not decode ${key} from this server (library gap for this version). Skipping such packets and carrying on.`); }
        else if (skipped % 500 === 0) logger.log(`[Protocol] ${skipped} undecodable packets skipped so far.`);
        return;
      }
      logger.log(`[!] Error: ${m}`);
    }); }

  return bot;
}

module.exports = { connect, safeChat };
