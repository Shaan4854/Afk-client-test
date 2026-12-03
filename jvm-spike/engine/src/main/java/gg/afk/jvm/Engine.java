package gg.afk.jvm;

import com.google.gson.*;
import com.google.gson.reflect.TypeToken;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.time.LocalTime;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicLong;

/**
 * The AFK engine: bot registry plus the same small HTTP API the Node and Rust
 * apps expose to their web UI (GET /api/bots, /api/poll, POST start/stop/command/captcha, ...).
 * The web UI itself is the Rust app's app.html, served from resources.
 */
public final class Engine {
    public interface Assets { byte[] read(String path) throws IOException; }

    final ScheduledExecutorService sched = Executors.newScheduledThreadPool(2, daemon("afk-sched"));
    final ExecutorService pool = Executors.newCachedThreadPool(daemon("afk-io"));
    private final Gson gson = new Gson();
    private final File dataDir;
    private final Assets assets;
    private final int port;
    private final List<Bot> bots = new CopyOnWriteArrayList<>();
    private final Deque<JsonObject> logs = new ArrayDeque<>();
    private final AtomicLong seq = new AtomicLong();
    private final Map<String, Deque<String>> chat = new HashMap<>();
    private ServerSocket server;
    public static final String VERSION = "jvm-0.1";

    private static ThreadFactory daemon(String n) {
        return r -> { Thread t = new Thread(r, n); t.setDaemon(true); return t; };
    }

    public Engine(File dataDir, Assets assets, int port) {
        this.dataDir = dataDir;
        this.assets = assets;
        this.port = port;
    }

    // ---- logs --------------------------------------------------------------

    void log(String bot, String type, String msg) {
        JsonObject o = new JsonObject();
        o.addProperty("seq", seq.incrementAndGet());
        o.addProperty("bot", bot);
        o.addProperty("type", type);
        o.addProperty("msg", msg.length() > 500 ? msg.substring(0, 500) : msg);
        o.addProperty("time", LocalTime.now().format(DateTimeFormatter.ofPattern("HH:mm:ss")));
        synchronized (logs) {
            logs.addLast(o);
            while (logs.size() > 1500) logs.removeFirst();
        }
        System.out.println("[" + bot + "] " + type + ": " + msg);
    }

    void chatHistory(String bot, String line) {
        synchronized (chat) {
            Deque<String> d = chat.computeIfAbsent(bot, k -> new ArrayDeque<>());
            d.addLast(LocalTime.now().format(DateTimeFormatter.ofPattern("HH:mm:ss")) + " " + line);
            while (d.size() > 500) d.removeFirst();
        }
    }

    // ---- persistence -------------------------------------------------------

    private File stateFile() { return new File(dataDir, "bots.json"); }

    synchronized void persist() {
        try {
            dataDir.mkdirs();
            List<BotCfg> l = new ArrayList<>();
            for (Bot b : bots) l.add(b.cfg);
            Files.write(stateFile().toPath(), gson.toJson(l).getBytes(StandardCharsets.UTF_8));
        } catch (IOException e) {
            System.err.println("persist failed: " + e);
        }
    }

    private void load() {
        try {
            if (!stateFile().exists()) return;
            List<BotCfg> l = gson.fromJson(new String(Files.readAllBytes(stateFile().toPath()), StandardCharsets.UTF_8), new TypeToken<List<BotCfg>>() {}.getType());
            if (l != null) for (BotCfg c : l) bots.add(new Bot(this, c));
        } catch (Exception e) {
            System.err.println("load failed: " + e);
        }
    }

    // ---- lifecycle ---------------------------------------------------------

    public void start() throws IOException {
        load();
        server = new ServerSocket(port, 50, InetAddress.getByName("127.0.0.1"));
        Thread t = new Thread(this::acceptLoop, "afk-http");
        t.setDaemon(true);
        t.start();
        System.out.println("AFK JVM engine " + VERSION + " listening on 127.0.0.1:" + port);
        for (Bot b : bots) if (b.cfg.autostart) b.start();
    }

    public void stopAll() {
        for (Bot b : bots) b.shutdown();
    }

    private void acceptLoop() {
        while (!server.isClosed()) {
            try {
                Socket s = server.accept();
                pool.execute(() -> serve(s));
            } catch (IOException e) {
                if (!server.isClosed()) System.err.println("accept: " + e);
            }
        }
    }

    // ---- HTTP --------------------------------------------------------------

    private void serve(Socket s) {
        try (s) {
            s.setSoTimeout(15000);
            InputStream in = new BufferedInputStream(s.getInputStream());
            String line = readLine(in);
            if (line == null || line.isEmpty()) return;
            String[] rl = line.split(" ");
            int clen = 0;
            String h;
            while ((h = readLine(in)) != null && !h.isEmpty()) {
                int c = h.indexOf(':');
                if (c > 0 && h.substring(0, c).equalsIgnoreCase("content-length")) clen = Integer.parseInt(h.substring(c + 1).trim());
            }
            byte[] body = new byte[clen];
            int got = 0;
            while (got < clen) { int n = in.read(body, got, clen - got); if (n < 0) break; got += n; }
            Object[] r;
            try {
                r = route(rl[0], rl[1], body);
            } catch (Throwable t) {
                r = new Object[]{500, "application/json", err("internal: " + t)};
            }
            byte[] out = r[2] instanceof byte[] b ? b : ((String) r[2]).getBytes(StandardCharsets.UTF_8);
            OutputStream os = s.getOutputStream();
            os.write(("HTTP/1.1 " + r[0] + (((int) r[0]) == 200 ? " OK" : " ERR") + "\r\nContent-Type: " + r[1] + "\r\nContent-Length: " + out.length
                    + "\r\nConnection: close\r\nAccess-Control-Allow-Origin: *\r\nCache-Control: no-store\r\n\r\n").getBytes(StandardCharsets.UTF_8));
            os.write(out);
            os.flush();
        } catch (IOException ignored) {
        }
    }

    private static String readLine(InputStream in) throws IOException {
        StringBuilder sb = new StringBuilder();
        int c;
        while ((c = in.read()) != -1) {
            if (c == '\n') break;
            if (c != '\r') sb.append((char) c);
        }
        return c == -1 && sb.length() == 0 ? null : sb.toString();
    }

    private String err(String m) { JsonObject o = new JsonObject(); o.addProperty("error", m); return o.toString(); }
    private Object[] ok(JsonElement e) { return new Object[]{200, "application/json", e.toString()}; }
    private Object[] okTrue() { JsonObject o = new JsonObject(); o.addProperty("ok", true); return ok(o); }
    private Object[] bad(String m) { return new Object[]{400, "application/json", err(m)}; }

    private Object[] route(String method, String target, byte[] body) throws IOException {
        String path = target, query = "";
        int qi = target.indexOf('?');
        if (qi >= 0) { path = target.substring(0, qi); query = target.substring(qi + 1); }
        Map<String, String> q = new HashMap<>();
        for (String kv : query.split("&")) {
            int e = kv.indexOf('=');
            if (e > 0) q.put(kv.substring(0, e), URLDecoder.decode(kv.substring(e + 1), StandardCharsets.UTF_8));
        }
        String[] seg = Arrays.stream(path.split("/")).filter(x -> !x.isEmpty()).toArray(String[]::new);
        JsonObject jb = new JsonObject();
        if (body.length > 0) {
            try { jb = JsonParser.parseString(new String(body, StandardCharsets.UTF_8)).getAsJsonObject(); } catch (Exception ignored) {}
        }
        if (method.equals("OPTIONS")) return new Object[]{200, "text/plain", ""};
        if (method.equals("GET") && seg.length == 0) return asset("app.html", "text/html; charset=utf-8");
        if (method.equals("GET") && seg.length >= 1 && seg[0].equals("themes"))
            return asset("themes/" + String.join("/", Arrays.copyOfRange(seg, 1, seg.length)), seg[seg.length - 1].endsWith(".json") ? "application/json" : "text/css");
        if (seg.length == 0 || !seg[0].equals("api")) return new Object[]{404, "application/json", err("not found")};
        if (seg.length == 2 && seg[1].equals("bots")) {
            if (method.equals("GET")) return ok(botsJson());
            if (method.equals("POST")) return addBot(jb);
        }
        if (seg.length == 2 && seg[1].equals("poll") && method.equals("GET")) return poll(q);
        if (seg.length == 2 && seg[1].equals("official-macros")) return ok(new JsonArray());
        if (seg.length == 2 && seg[1].equals("community-macros")) return ok(new JsonArray());
        if (seg.length >= 3 && seg[1].equals("bots")) {
            Bot b = byId(seg[2]);
            if (b == null) return bad("no such bot");
            if (seg.length == 3) {
                if (method.equals("DELETE")) { b.stop(); bots.remove(b); persist(); return okTrue(); }
                if (method.equals("PATCH")) {
                    if (jb.has("host") && !jb.get("host").getAsString().trim().isEmpty()) {
                        String h = jb.get("host").getAsString().trim();
                        b.cfg.host = (jb.has("port") && !h.contains(":")) ? h + ":" + jb.get("port").getAsInt() : h;
                    }
                    persist();
                    return ok(botJson(bots.indexOf(b), b));
                }
            }
            if (seg.length == 4) {
                String a = seg[3];
                if (method.equals("POST")) switch (a) {
                    case "start": b.start(); return okTrue();
                    case "stop": b.stop(); return okTrue();
                    case "toggle":
                        b.cfg.toggles.put(jb.has("key") ? jb.get("key").getAsString() : "", !jb.has("value") || jb.get("value").getAsBoolean());
                        persist();
                        return okTrue();
                    case "command": {
                        String line = jb.has("line") ? jb.get("line").getAsString().trim() : "";
                        if (line.isEmpty()) return bad("empty");
                        String e = b.say(line);
                        return e == null ? okTrue() : bad(e);
                    }
                    case "captcha": {
                        String ans = jb.has("answer") ? jb.get("answer").getAsString().trim() : "";
                        if (ans.isEmpty()) return bad("empty answer");
                        String e = b.answer(ans);
                        return e == null ? okTrue() : bad(e);
                    }
                    default: return bad("not supported in the JVM engine: " + a);
                }
                if (method.equals("GET") && a.equals("chat")) {
                    JsonArray arr = new JsonArray();
                    synchronized (chat) {
                        for (String l : chat.getOrDefault(b.cfg.name, new ArrayDeque<>())) {
                            JsonObject o = new JsonObject(); o.addProperty("ts", 0); o.addProperty("line", l); arr.add(o);
                        }
                    }
                    return ok(arr);
                }
                if (method.equals("GET") && a.equals("mapdata")) {
                    int id = Integer.parseInt(q.getOrDefault("id", "-1"));
                    byte[] m = b.maps.get(id);
                    if (m == null) return bad("no data for this map yet");
                    JsonObject o = new JsonObject();
                    o.addProperty("mapId", id);
                    JsonArray c = new JsonArray();
                    for (byte x : m) c.add(x & 0xff);
                    o.add("colors", c);
                    return ok(o);
                }
                if (a.equals("waypoints")) return method.equals("GET") ? ok(gson.toJsonTree(b.cfg.waypoints)) : okTrue();
                if (a.equals("saved")) return method.equals("GET") ? ok(gson.toJsonTree(b.cfg.saved)) : okTrue();
            }
            return bad("not supported in the JVM engine");
        }
        return new Object[]{404, "application/json", err("not found")};
    }

    private Object[] asset(String name, String type) {
        try {
            return new Object[]{200, type, assets.read(name)};
        } catch (IOException e) {
            return new Object[]{404, "text/plain", "nope"};
        }
    }

    private Bot byId(String id) {
        try { return bots.get(Integer.parseInt(id)); } catch (Exception e) { return null; }
    }

    private Object[] addBot(JsonObject v) {
        String username = v.has("username") ? v.get("username").getAsString().trim() : "";
        if (username.isEmpty()) return bad("username required");
        String host = v.has("host") ? v.get("host").getAsString().trim() : "";
        int port = v.has("port") ? v.get("port").getAsInt() : 25565;
        String name = v.has("name") && !v.get("name").getAsString().isEmpty() ? v.get("name").getAsString() : username;
        for (Bot b : bots) if (b.cfg.name.equals(name)) return bad("a bot with this name already exists");
        BotCfg c = new BotCfg();
        c.name = name; c.username = username; c.host = host.isEmpty() ? "127.0.0.1:25565" : host + ":" + port;
        c.auth = "offline";
        Bot b = new Bot(this, c);
        bots.add(b);
        persist();
        b.start();
        JsonObject o = new JsonObject(); o.addProperty("ok", true); o.addProperty("name", name);
        return ok(o);
    }

    private JsonObject botJson(int id, Bot b) {
        JsonObject o = new JsonObject();
        o.addProperty("id", id);
        o.addProperty("name", b.cfg.name);
        o.addProperty("username", b.cfg.username);
        o.addProperty("auth", b.cfg.auth);
        o.addProperty("state", b.running() ? "running" : "stopped");
        o.addProperty("host", b.cfg.host);
        o.add("toggles", gson.toJsonTree(b.cfg.toggles));
        o.add("macros", new JsonArray());
        JsonObject st = new JsonObject();
        st.addProperty("health", b.joined ? b.health : 0);
        st.addProperty("food", b.joined ? b.food : 0);
        st.addProperty("x", Math.round(b.x * 10) / 10.0);
        st.addProperty("y", Math.round(b.y * 10) / 10.0);
        st.addProperty("z", Math.round(b.z * 10) / 10.0);
        st.addProperty("needsHuman", b.needsHuman ? "captcha" : "");
        if (b.needsHuman) {
            JsonObject c = new JsonObject();
            if (b.lastMapId >= 0) c.addProperty("mapId", b.lastMapId);
            st.add("captcha", c);
        } else st.add("captcha", JsonNull.INSTANCE);
        st.add("msa", JsonNull.INSTANCE);
        st.addProperty("joined", b.joined);
        o.add("status", st);
        return o;
    }

    private JsonArray botsJson() {
        JsonArray a = new JsonArray();
        for (int i = 0; i < bots.size(); i++) a.add(botJson(i, bots.get(i)));
        return a;
    }

    private Object[] poll(Map<String, String> q) {
        Integer id = null;
        try { id = Integer.parseInt(q.get("bot")); } catch (Exception ignored) {}
        long after = 0;
        try { after = Long.parseLong(q.getOrDefault("after", "0")); } catch (Exception ignored) {}
        Bot sel = id != null && id >= 0 && id < bots.size() ? bots.get(id) : null;
        JsonArray l = new JsonArray();
        synchronized (logs) {
            for (JsonObject o : logs)
                if (o.get("seq").getAsLong() > after && (sel == null || o.get("bot").getAsString().equals(sel.cfg.name))) l.add(o);
        }
        JsonObject r = new JsonObject();
        r.add("bots", botsJson());
        r.add("logs", l);
        if (sel != null) {
            JsonObject st = new JsonObject();
            st.addProperty("id", id);
            st.add("status", botJson(id, sel).get("status"));
            r.add("state", st);
        } else r.add("state", JsonNull.INSTANCE);
        r.addProperty("version", VERSION);
        return ok(r);
    }
}
