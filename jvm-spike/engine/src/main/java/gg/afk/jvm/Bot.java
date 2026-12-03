package gg.afk.jvm;

import net.kyori.adventure.key.Key;
import net.kyori.adventure.text.Component;
import org.cloudburstmc.math.vector.Vector3d;
import org.geysermc.mcprotocollib.network.Session;
import org.geysermc.mcprotocollib.network.event.session.*;
import org.geysermc.mcprotocollib.network.factory.ClientNetworkSessionFactory;
import org.geysermc.mcprotocollib.network.packet.Packet;
import org.geysermc.mcprotocollib.protocol.MinecraftProtocol;
import org.geysermc.mcprotocollib.protocol.data.game.ResourcePackStatus;
import org.geysermc.mcprotocollib.protocol.data.game.ClientCommand;
import org.geysermc.mcprotocollib.protocol.data.game.entity.player.HandPreference;
import org.geysermc.mcprotocollib.protocol.data.game.setting.ChatVisibility;
import org.geysermc.mcprotocollib.protocol.data.game.setting.ParticleStatus;
import org.geysermc.mcprotocollib.protocol.data.game.setting.SkinPart;
import org.geysermc.mcprotocollib.protocol.packet.common.clientbound.*;
import org.geysermc.mcprotocollib.protocol.packet.common.serverbound.*;
import org.geysermc.mcprotocollib.protocol.packet.configuration.clientbound.*;
import org.geysermc.mcprotocollib.protocol.packet.ingame.clientbound.*;
import org.geysermc.mcprotocollib.protocol.packet.ingame.clientbound.entity.player.*;
import org.geysermc.mcprotocollib.protocol.packet.ingame.clientbound.level.ClientboundMapItemDataPacket;
import org.geysermc.mcprotocollib.protocol.packet.ingame.clientbound.title.*;
import org.geysermc.mcprotocollib.protocol.packet.ingame.serverbound.*;
import org.geysermc.mcprotocollib.protocol.packet.ingame.serverbound.level.ServerboundAcceptTeleportationPacket;
import org.geysermc.mcprotocollib.protocol.packet.ingame.serverbound.level.ServerboundChunkBatchReceivedPacket;
import org.geysermc.mcprotocollib.protocol.packet.ingame.clientbound.level.ClientboundChunkBatchFinishedPacket;
import org.geysermc.mcprotocollib.protocol.packet.ingame.serverbound.player.*;

import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;

/**
 * One AFK bot on top of MCProtocolLib (Minecraft 1.21.4, offline mode).
 * Keeps the connection alive (keepalive, ping/pong, teleport acks, tick end),
 * logs chat, sends chat/commands on request, reconnects with backoff, and parks
 * (never answers, never retries) when the server shows a captcha.
 */
final class Bot {
    final BotCfg cfg;
    private final Engine eng;
    private final Object lock = new Object();

    volatile Session session;
    volatile boolean wantRun;
    volatile boolean connecting;
    volatile boolean joined;
    volatile boolean needsHuman;
    volatile int lastMapId = -1;
    volatile float health = 0;
    volatile int food = 0;
    volatile double x, y, z;
    volatile float yaw, pitch;
    final Map<Integer, byte[]> maps = new HashMap<>();

    private long joinedAt;
    private long connectedAt;
    private int attempt;
    private volatile boolean gotPos;
    private boolean infoSent;
    private long tickN;
    private ScheduledFuture<?> ticker, retry;
    private long lastAntiAfk;
    // jump state
    private boolean jumping;
    private double jumpVy, baseY;
    private long seenPlayPackets;

    Bot(Engine eng, BotCfg cfg) {
        this.eng = eng;
        this.cfg = cfg;
    }

    boolean toggle(String k) {
        return cfg.toggles.getOrDefault(k, true);
    }

    void log(String type, String msg) {
        eng.log(cfg.name, type, msg);
    }

    // ---- lifecycle -------------------------------------------------------

    void start() {
        synchronized (lock) {
            wantRun = true;
            cfg.autostart = true;
            attempt = 0;
            if (retry != null) retry.cancel(false);
        }
        eng.persist();
        eng.pool.execute(this::connect);
    }

    void stop() {
        Session s;
        synchronized (lock) {
            wantRun = false;
            cfg.autostart = false;
            if (retry != null) retry.cancel(false);
            s = session;
            session = null;
            stopTicker();
        }
        eng.persist();
        joined = false;
        if (s != null) {
            try { s.disconnect("stopped"); } catch (Throwable ignored) {}
        }
        log("system", "stopped");
    }

    boolean running() {
        return wantRun;
    }

    private void connect() {
        synchronized (lock) {
            if (!wantRun || connecting) return;
            connecting = true;
        }
        try {
            String host = cfg.host;
            int port = 25565;
            int i = host.lastIndexOf(':');
            if (i > 0 && host.indexOf(':') == i) {
                try { port = Integer.parseInt(host.substring(i + 1)); host = host.substring(0, i); } catch (NumberFormatException ignored) {}
            }
            if (!"offline".equals(cfg.auth)) {
                log("error", "only offline-mode accounts are supported in this build");
                wantRun = false;
                return;
            }
            log("system", "connecting to " + host + ":" + port + " as " + cfg.username + " (attempt " + (attempt + 1) + ")");
            UUID id = UUID.nameUUIDFromBytes(("OfflinePlayer:" + cfg.username).getBytes(StandardCharsets.UTF_8));
            MinecraftProtocol proto = new MinecraftProtocol(new org.geysermc.mcprotocollib.auth.GameProfile(id, cfg.username), null);
            Session s = ClientNetworkSessionFactory.factory().setAddress(host, port).setProtocol(proto).create();
            gotPos = false;
            infoSent = false;
            joined = false;
            connectedAt = System.currentTimeMillis();
            s.addListener(new Listener());
            session = s;
            ((org.geysermc.mcprotocollib.network.ClientSession) s).connect(false);
        } catch (Throwable t) {
            log("error", "connect failed: " + t);
            scheduleReconnect("connect error");
        } finally {
            connecting = false;
        }
    }

    private void scheduleReconnect(String why) {
        synchronized (lock) {
            if (!wantRun) return;
            if (needsHuman) {
                log("system", "parked: waiting for a human (" + why + "), not reconnecting");
                return;
            }
            int[] backoff = {3, 5, 10, 20, 30, 60};
            int d = backoff[Math.min(attempt, backoff.length - 1)];
            attempt++;
            log("system", "reconnecting in " + d + "s (" + why + ")");
            if (retry != null) retry.cancel(false);
            retry = eng.sched.schedule(() -> eng.pool.execute(this::connect), d, TimeUnit.SECONDS);
        }
    }

    void setNeedsHuman(boolean on) {
        if (needsHuman != on) log("system", on ? "captcha/verification detected: waiting for a human (the bot never answers by itself)" : "captcha flag cleared");
        needsHuman = on;
    }

    /** Chat or command typed by the user. Refused while a captcha is pending (a chat line could read as a wrong answer). */
    String say(String line) {
        if (needsHuman) return "captcha pending: answer it in the captcha box, nothing else is sent";
        return send(line);
    }

    /** The human's own captcha answer, relayed as chat. The bot never computes one. */
    String answer(String a) {
        String r = send(a);
        if (r == null) { setNeedsHuman(false); log("system", "captcha answer sent by the human"); }
        return r;
    }

    private String send(String line) {
        Session s = session;
        if (s == null || !joined || !s.isConnected()) return "bot is not running";
        if (line.startsWith("/")) s.send(new ServerboundChatCommandPacket(line.substring(1)));
        else s.send(new ServerboundChatPacket(line, System.currentTimeMillis(), 0L, null, 0, new BitSet()));
        log("mc", "> " + line);
        return null;
    }

    // ---- per-tick loop (20 Hz): tick end, position reminder, anti-AFK ----

    private void startTicker() {
        synchronized (lock) {
            if (ticker != null) ticker.cancel(false);
            tickN = 0;
            lastAntiAfk = System.currentTimeMillis();
            ticker = eng.sched.scheduleAtFixedRate(this::tick, 50, 50, TimeUnit.MILLISECONDS);
        }
    }

    private void stopTicker() {
        if (ticker != null) ticker.cancel(false);
        ticker = null;
    }

    private void tick() {
        try {
            Session s = session;
            if (s == null || !s.isConnected() || !joined || !gotPos) return;
            tickN++;
            if (jumping) {
                y += jumpVy;
                jumpVy = (jumpVy - 0.08) * 0.98;
                boolean land = y <= baseY && jumpVy < 0;
                if (land) { y = baseY; jumping = false; }
                s.send(new ServerboundMovePlayerPosRotPacket(!jumping, false, x, y, z, yaw, pitch));
            } else if (tickN % 20 == 0) {
                s.send(new ServerboundMovePlayerPosRotPacket(true, false, x, y, z, yaw, pitch));
            } else if (tickN % 20 == 10) {
                s.send(new ServerboundMovePlayerStatusOnlyPacket(true, false));
            }
            s.send(ServerboundClientTickEndPacket.INSTANCE);
            long now = System.currentTimeMillis();
            if (now - lastAntiAfk >= 45_000) {
                lastAntiAfk = now;
                // Same rule as the Node app: no anti-AFK motion while a captcha is pending.
                if (toggle("antiAfkEnabled") && !needsHuman && !jumping) {
                    yaw = (yaw + 90f) % 360f;
                    jumping = true; jumpVy = 0.42; baseY = y;
                }
            }
        } catch (Throwable t) {
            log("error", "tick: " + t);
        }
    }

    // ---- packets -----------------------------------------------------------

    private final class Listener extends SessionAdapter {
        @Override public void connected(ConnectedEvent e) {
            log("system", "tcp connected, logging in");
        }

        @Override public void packetReceived(Session s, Packet p) {
            try {
                handle(s, p);
            } catch (Throwable t) {
                log("error", "packet " + p.getClass().getSimpleName() + ": " + t);
            }
        }

        @Override public void packetError(PacketErrorEvent e) {
            // A packet we do not need failed to decode: keep the connection.
            log("error", "packet error: " + e.getCause());
            e.setSuppress(true);
        }

        @Override public void disconnected(DisconnectedEvent e) {
            if (session != e.getSession() && session != null) return; // stale session
            String reason = Text.plain(e.getReason());
            if (e.getCause() != null && reason.isEmpty()) reason = String.valueOf(e.getCause());
            log("system", "disconnected: " + reason);
            boolean wasJoined = joined;
            joined = false;
            stopTicker();
            session = null;
            if (Text.looksLikeCaptcha(reason) && !Text.looksLikeSuccess(reason)) {
                setNeedsHuman(true);
                log("system", "kicked by a verification challenge: parked, no retry");
            }
            if (wantRun) {
                if (System.currentTimeMillis() - connectedAt > 60_000) attempt = 0;
                scheduleReconnect(wasJoined ? "kicked/disconnected" : "could not join");
            }
        }
    }

    private void clientInfo(Session s) {
        s.send(new ServerboundClientInformationPacket("en_us", 2, ChatVisibility.FULL, true,
                List.of(SkinPart.values()), HandPreference.RIGHT_HAND, false, true, ParticleStatus.MINIMAL));
        byte[] brand = "vanilla".getBytes(StandardCharsets.UTF_8);
        byte[] data = new byte[brand.length + 1];
        data[0] = (byte) brand.length;
        System.arraycopy(brand, 0, data, 1, brand.length);
        s.send(new ServerboundCustomPayloadPacket(Key.key("minecraft:brand"), data));
    }

    private void chatLine(String kind, String text) {
        if (text.isEmpty()) return;
        log("chat", text);
        eng.chatHistory(cfg.name, text);
        if (Text.looksLikeCaptcha(text)) {
            if (Text.looksLikeSuccess(text) && !text.toLowerCase().contains("wrong")) {
                if (needsHuman) setNeedsHuman(false);
            } else setNeedsHuman(true);
        }
    }

    private final Set<String> seenTypes = new HashSet<>();

    private void handle(Session s, Packet p) {
        if (seenTypes.size() < 80 && seenTypes.add(p.getClass().getSimpleName())) log("debug", "first " + p.getClass().getSimpleName());
        if (p instanceof ClientboundChunkBatchFinishedPacket) s.send(new ServerboundChunkBatchReceivedPacket(20f));
        if (p instanceof ClientboundRegistryDataPacket || p instanceof ClientboundSelectKnownPacks) {
            if (!infoSent) { infoSent = true; clientInfo(s); }
        } else if (p instanceof ClientboundPingPacket ping) {
            s.send(new ServerboundPongPacket(ping.getId()));
        } else if (p instanceof ClientboundResourcePackPushPacket rp) {
            log("system", "resource pack offered (" + (rp.isRequired() ? "required" : "optional") + "): accepting without downloading");
            s.send(new ServerboundResourcePackPacket(rp.getId(), ResourcePackStatus.ACCEPTED));
            s.send(new ServerboundResourcePackPacket(rp.getId(), ResourcePackStatus.SUCCESSFULLY_LOADED));
        } else if (p instanceof ClientboundLoginPacket) {
            joined = true;
            joinedAt = System.currentTimeMillis();
            seenPlayPackets = 0;
            log("system", "joined " + cfg.host + " as " + cfg.username);
            startTicker();
        } else if (p instanceof ClientboundPlayerPositionPacket pos) {
            Vector3d v = pos.getPosition();
            boolean rel = !pos.getRelatives().isEmpty();
            if (rel && gotPos) {
                x += pos.getRelatives().contains(org.geysermc.mcprotocollib.protocol.data.game.entity.player.PositionElement.X) ? v.getX() : 0;
                y += pos.getRelatives().contains(org.geysermc.mcprotocollib.protocol.data.game.entity.player.PositionElement.Y) ? v.getY() : 0;
                z += pos.getRelatives().contains(org.geysermc.mcprotocollib.protocol.data.game.entity.player.PositionElement.Z) ? v.getZ() : 0;
            } else { x = v.getX(); y = v.getY(); z = v.getZ(); }
            yaw = pos.getYRot(); pitch = pos.getXRot();
            jumping = false;
            s.send(new ServerboundAcceptTeleportationPacket(pos.getId()));
            s.send(new ServerboundMovePlayerPosRotPacket(false, false, x, y, z, yaw, pitch));
            if (!gotPos) { gotPos = true; attempt = 0; log("system", "play: position confirmed at " + Math.round(x) + " " + Math.round(y) + " " + Math.round(z)); }
        } else if (p instanceof ClientboundSetHealthPacket h) {
            health = h.getHealth(); food = h.getFood();
            if (health <= 0 && toggle("autoRespawnEnabled")) {
                s.send(new ServerboundClientCommandPacket(ClientCommand.RESPAWN));
                log("system", "died: respawning");
            }
        } else if (p instanceof ClientboundSystemChatPacket c) {
            String t = Text.plain(c.getContent());
            if (c.isOverlay()) chatLine("bar", "[ActionBar] " + t);
            else chatLine("system", t);
        } else if (p instanceof ClientboundPlayerChatPacket c) {
            String body = c.getUnsignedContent() != null ? Text.plain(c.getUnsignedContent()) : c.getContent();
            chatLine("player", "<" + Text.plain(c.getName()) + "> " + body);
        } else if (p instanceof ClientboundDisguisedChatPacket c) {
            chatLine("disguised", Text.plain(c.getMessage()));
        } else if (p instanceof ClientboundSetActionBarTextPacket c) {
            chatLine("bar", "[ActionBar] " + Text.plain(c.getText()));
        } else if (p instanceof ClientboundSetTitleTextPacket c) {
            chatLine("title", "[Title] " + Text.plain(c.getText()));
        } else if (p instanceof ClientboundSetSubtitleTextPacket c) {
            chatLine("subtitle", "[Subtitle] " + Text.plain(c.getText()));
        } else if (p instanceof ClientboundMapItemDataPacket m) {
            storeMap(m);
            // A map image right after join is a verification challenge (Sonar & friends).
            if (joined && System.currentTimeMillis() - joinedAt < 25_000 && !needsHuman) setNeedsHuman(true);
            lastMapId = m.getMapId();
        }
        if (joined && ++seenPlayPackets == 1) log("system", "play: first packets arriving");
    }

    private void storeMap(ClientboundMapItemDataPacket m) {
        var d = m.getData();
        if (d == null) return;
        byte[] full = maps.computeIfAbsent(m.getMapId(), k -> new byte[128 * 128]);
        int w = d.getColumns(), h = d.getRows(), sx = d.getX(), sy = d.getY();
        byte[] src = d.getData();
        for (int i = 0; i < src.length && w > 0; i++) {
            int xx = sx + i % w, yy = sy + i / w;
            if (xx < 128 && yy < 128) full[yy * 128 + xx] = src[i];
        }
    }

    void shutdown() {
        wantRun = false;
        Session s = session;
        stopTicker();
        if (s != null) try { s.disconnect("shutdown"); } catch (Throwable ignored) {}
    }
}
