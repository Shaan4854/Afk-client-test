//! WEBUI=1: localhost web UI (tabs Console/Inventory/Map/Controls/Settings/More,
//! 10 Stitch themes, d-pad, captcha map viewer, multi-bot) served by the binary
//! itself. The Android app shows it in a WebView. Same UI files as the Node app
//! (rust-spike/ui/, themes by the Node track), different backend: plain HTTP/JSON
//! on 127.0.0.1:WEBUI_PORT (default 8765), no socket.io.
//!
//! Bot never solves a captcha: it only STORES map data it receives; the human
//! reads the image in the UI and the answer goes to chat only from the UI.

use azalea::inventory::operations::{ClickOperation, PickupClick, QuickMoveClick, SwapClick, ThrowClick};
use azalea::prelude::*;
use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::{Mutex, OnceLock};

const INDEX_HTML: &str = include_str!("../ui/app.html");
const THEME_INDEX: &str = include_str!("../ui/themes/index.json");

fn theme_css(id: &str) -> Option<&'static str> {
    Some(match id {
        "blueprint" => include_str!("../ui/themes/blueprint.css"),
        "deep-slate" => include_str!("../ui/themes/deep-slate.css"),
        "field-radio" => include_str!("../ui/themes/field-radio.css"),
        "mono-terminal" => include_str!("../ui/themes/mono-terminal.css"),
        "newsprint" => include_str!("../ui/themes/newsprint.css"),
        "oled-black" => include_str!("../ui/themes/oled-black.css"),
        "pixel-craft" => include_str!("../ui/themes/pixel-craft.css"),
        "racing-dash" => include_str!("../ui/themes/racing-dash.css"),
        "soft-paper" => include_str!("../ui/themes/soft-paper.css"),
        "studio-hardware" => include_str!("../ui/themes/studio-hardware.css"),
        "swiss-grid" => include_str!("../ui/themes/swiss-grid.css"),
        _ => return None,
    })
}

// ---- shared state ----------------------------------------------------------

#[derive(Clone, serde::Serialize, serde::Deserialize, Default)]
pub struct BotCfg {
    pub name: String,
    pub host: String,
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub waypoints: Vec<serde_json::Value>,
    #[serde(default)]
    pub saved: Vec<String>,
    #[serde(default)]
    pub settings: serde_json::Value,
    #[serde(default)]
    pub toggles: HashMap<String, bool>,
    /// "offline" (default) or "microsoft". With "microsoft" the username
    /// field is the Microsoft account email (the auth cache key).
    #[serde(default)]
    pub auth: String,
}

/// Microsoft-signed-in bots connect under their real gamertag, which differs
/// from the bot's config name (the email). These maps translate between the
/// two so the console, reconnect entries and the controls registry still
/// match the right bot.
static NAME_FWD: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new(); // profile -> cfg
static NAME_REV: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new(); // cfg -> profile

pub fn set_profile_name(cfg: &str, profile: &str) {
    NAME_FWD
        .get_or_init(|| Mutex::new(HashMap::new()))
        .lock()
        .unwrap()
        .insert(profile.to_string(), cfg.to_string());
    NAME_REV
        .get_or_init(|| Mutex::new(HashMap::new()))
        .lock()
        .unwrap()
        .insert(cfg.to_string(), profile.to_string());
}

/// Map a profile name (gamertag) back to the bot's config name; identity for
/// offline bots.
pub fn cfg_name(name: &str) -> String {
    NAME_FWD
        .get_or_init(|| Mutex::new(HashMap::new()))
        .lock()
        .unwrap()
        .get(name)
        .cloned()
        .unwrap_or_else(|| name.to_string())
}

fn profile_name(name: &str) -> String {
    NAME_REV
        .get_or_init(|| Mutex::new(HashMap::new()))
        .lock()
        .unwrap()
        .get(name)
        .cloned()
        .unwrap_or_else(|| name.to_string())
}

static BOTS: OnceLock<Mutex<Vec<BotCfg>>> = OnceLock::new();
fn bots() -> std::sync::MutexGuard<'static, Vec<BotCfg>> {
    BOTS.get_or_init(|| Mutex::new(Vec::new())).lock().unwrap()
}

const MAX_LOGS: usize = 400;
#[derive(Clone)]
pub struct LogLine {
    pub seq: u64,
    pub bot: String,
    pub kind: String,
    pub msg: String,
    pub time: String,
}
static LOGS: OnceLock<Mutex<VecDeque<LogLine>>> = OnceLock::new();
static LOG_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

pub fn log_push(bot: &str, kind: &str, msg: &str) {
    let bot = cfg_name(bot);
    let seq = LOG_SEQ.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
    let line = LogLine {
        seq,
        bot,
        kind: kind.to_string(),
        msg: msg.chars().take(500).collect(),
        time: chrono::Local::now().format("%H:%M:%S").to_string(),
    };
    let mut logs = LOGS.get_or_init(|| Mutex::new(VecDeque::new())).lock().unwrap();
    logs.push_back(line);
    while logs.len() > MAX_LOGS {
        logs.pop_front();
    }
}

static NEEDS_HUMAN: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
pub fn set_needs_human(name: &str, on: bool) {
    // Normalize to the cfg name: callers pass the profile name (from azalea
    // events) or the cfg name (UI/API), and bot_json checks the cfg name.
    let name = cfg_name(name);
    let set = NEEDS_HUMAN.get_or_init(|| Mutex::new(HashSet::new()));
    let mut set = set.lock().unwrap();
    if on {
        set.insert(name);
    } else {
        set.remove(&name);
    }
}

/// Latest 128x128 map color buffers by map id (captcha maps).
static MAPS: OnceLock<Mutex<HashMap<u32, Vec<u8>>>> = OnceLock::new();
static LAST_MAP: OnceLock<Mutex<(String, u32)>> = OnceLock::new();

pub fn map_store(bot: &str, p: &azalea::protocol::packets::game::c_map_item_data::ClientboundMapItemData) {
    let mut maps = MAPS.get_or_init(|| Mutex::new(HashMap::new())).lock().unwrap();
    let entry = maps.entry(p.map_id).or_insert_with(|| vec![0u8; 128 * 128]);
    if let Some(patch) = &p.color_patch.0 {
        for (i, c) in patch.map_colors.iter().enumerate() {
            let x = patch.start_x as usize + (i % patch.width as usize);
            let y = patch.start_y as usize + (i / patch.width as usize);
            if x < 128 && y < 128 {
                entry[y * 128 + x] = *c;
            }
        }
    }
    *LAST_MAP.get_or_init(|| Mutex::new((String::new(), 0))).lock().unwrap() = (bot.to_string(), p.map_id);
}

/// Per-bot autoclicker task handles.
static CLICKERS: OnceLock<Mutex<HashMap<String, tokio::task::AbortHandle>>> = OnceLock::new();
/// Per-bot follow task handles.
static FOLLOWS: OnceLock<Mutex<HashMap<String, tokio::task::AbortHandle>>> = OnceLock::new();
/// Held d-pad keys: "bot/key" so stopGoto/stop can release everything.
static HELD: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
/// Held sneak per bot (resend loop).
static SNEAK_HELD: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();

fn state_path() -> String {
    let home = std::env::var("HOME").unwrap_or_else(|_| ".".into());
    format!("{home}/webui-bots.json")
}

fn persist() {
    let b = bots().clone();
    if let Ok(s) = serde_json::to_string_pretty(&b) {
        let _ = std::fs::write(state_path(), s);
    }
}

fn load_persisted() -> Vec<BotCfg> {
    std::fs::read_to_string(state_path())
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

/// Seed the bot list from the startup accounts (called once from main()).
pub fn seed(names_hosts: Vec<(String, String)>) {
    let mut b = bots();
    if b.is_empty() {
        *b = load_persisted();
    }
    for (name, host) in names_hosts {
        if !b.iter().any(|c| c.name == name) {
            b.push(BotCfg { name: name.clone(), host, username: name, ..Default::default() });
        }
    }
    drop(b);
    persist();
}

fn cfg_by_id(id: usize) -> Option<BotCfg> {
    bots().get(id).cloned()
}

fn cfg_index(name: &str) -> Option<usize> {
    bots().iter().position(|c| c.name == name)
}

fn live_bot(name: &str) -> Option<Client> {
    let reg = crate::CTRL_BOTS
        .get_or_init(|| Mutex::new(HashMap::new()))
        .lock()
        .unwrap();
    reg.get(name)
        .cloned()
        .or_else(|| reg.get(&profile_name(name)).cloned())
}

pub fn toggle_get(name: &str, key: &str) -> bool {
    bots()
        .iter()
        .find(|c| c.name == name)
        .and_then(|c| c.toggles.get(key).copied())
        .unwrap_or(true)
}

// ---- bot list / state JSON ---------------------------------------------------

fn bot_json(id: usize, c: &BotCfg) -> serde_json::Value {
    let client = live_bot(&c.name);
    // A bot counts as running while its session thread is alive too, not only
    // after join: otherwise the header/button showed "stopped"/Start through
    // the whole connect (the phone bug). SPAWNING stays set for the session's
    // whole life, including reconnect waits.
    let spawning = SPAWNING
        .get_or_init(|| Mutex::new(HashSet::new()))
        .lock()
        .unwrap()
        .contains(&c.name);
    let running = (client.is_some() || spawning) && !crate::is_stopped(&c.name);
    let needs = NEEDS_HUMAN
        .get_or_init(|| Mutex::new(HashSet::new()))
        .lock()
        .unwrap()
        .contains(&c.name);
    let last_map = LAST_MAP
        .get_or_init(|| Mutex::new((String::new(), 0)))
        .lock()
        .unwrap()
        .clone();
    let captcha = if needs && last_map.0 == c.name {
        serde_json::json!({"mapId": last_map.1})
    } else if needs {
        serde_json::json!({})
    } else {
        serde_json::Value::Null
    };
    let (hp, food, x, y, z) = match &client {
        // azalea panics when health/position components are read on a client
        // whose connection just died (stop_bot drops it before the disconnect
        // event lands). A dead read must not kill the whole /api/bots reply.
        Some(b) => std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let p = b.position();
            (b.health(), b.hunger().food, p.x, p.y, p.z)
        }))
        .unwrap_or((0.0, 0, 0.0, 0.0, 0.0)),
        None => (0.0, 0, 0.0, 0.0, 0.0),
    };
    let macros: Vec<serde_json::Value> = crate::tmacros()
        .iter()
        .map(|m| serde_json::json!({"name": m.get("name").and_then(|v| v.as_str()).unwrap_or("macro")}))
        .collect();
    serde_json::json!({
        "id": id,
        "name": c.name,
        "username": c.username,
        "auth": c.auth,
        "state": if running { "running" } else { "stopped" },
        "host": c.host,
        "toggles": c.toggles,
        "macros": macros,
        "status": {
            "health": hp, "food": food,
            "x": (x * 10.0).round() / 10.0, "y": (y * 10.0).round() / 10.0, "z": (z * 10.0).round() / 10.0,
            "needsHuman": if needs { "captcha" } else { "" },
            "captcha": captcha,
            "msa": crate::msa::pending(&c.name),
        }
    })
}

fn bots_json() -> serde_json::Value {
    let b = bots();
    serde_json::Value::Array(b.iter().enumerate().map(|(i, c)| bot_json(i, c)).collect())
}

// ---- HTTP plumbing -----------------------------------------------------------

pub async fn serve(port: u16) {
    // Pre-play (handshake/login/configuration) visibility: azalea notes one
    // short line per step; attribute it to the bot that is connecting.
    tokio::spawn(async move {
        loop {
            for line in azalea::preplay::drain() {
                let target = line.split_once(": ").and_then(|(head, _)| {
                    let cand = cfg_name(head);
                    if bots().iter().any(|b| b.name == cand) {
                        Some(cand)
                    } else {
                        None
                    }
                });
                let target = target.or_else(|| {
                    let s = SPAWNING.get_or_init(|| Mutex::new(HashSet::new())).lock().unwrap();
                    if s.len() == 1 {
                        s.iter().next().cloned()
                    } else {
                        None
                    }
                });
                if let Some(t) = target {
                    log_push(&t, "system", &line);
                }
            }
            tokio::time::sleep(std::time::Duration::from_millis(500)).await;
        }
    });
    let listener = match tokio::net::TcpListener::bind(("127.0.0.1", port)).await {
        Ok(l) => l,
        Err(e) => {
            eprintln!("webui: bind 127.0.0.1:{port} failed: {e}");
            return;
        }
    };
    eprintln!("webui: http://127.0.0.1:{port}/");
    loop {
        let (stream, _) = match listener.accept().await {
            Ok(v) => v,
            Err(_) => continue,
        };
        tokio::spawn(async move {
            let _ = handle_conn(stream).await;
        });
    }
}

async fn handle_conn(mut stream: tokio::net::TcpStream) -> anyhow::Result<()> {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let mut buf = vec![0u8; 64 * 1024];
    let mut n = 0usize;
    let header_end;
    loop {
        let r = stream.read(&mut buf[n..]).await?;
        if r == 0 {
            return Ok(());
        }
        n += r;
        if let Some(pos) = find_subslice(&buf[..n], b"\r\n\r\n") {
            header_end = pos;
            break;
        }
        if n == buf.len() {
            return Ok(());
        }
    }
    let head = String::from_utf8_lossy(&buf[..header_end]).to_string();
    let mut lines = head.lines();
    let req = lines.next().unwrap_or("");
    let mut parts = req.split_whitespace();
    let method = parts.next().unwrap_or("").to_string();
    let target = parts.next().unwrap_or("/").to_string();
    let mut content_len = 0usize;
    for l in lines {
        if let Some(v) = l.to_ascii_lowercase().strip_prefix("content-length:") {
            content_len = v.trim().parse().unwrap_or(0);
        }
    }
    let body_start = header_end + 4;
    let mut body = buf[body_start..n].to_vec();
    while body.len() < content_len {
        let mut chunk = [0u8; 8192];
        let r = stream.read(&mut chunk).await?;
        if r == 0 {
            break;
        }
        body.extend_from_slice(&chunk[..r]);
    }
    body.truncate(content_len);

    let (status, ctype, out) = route(&method, &target, &body).await;
    let resp = format!(
        "HTTP/1.1 {status}\r\ncontent-type: {ctype}\r\ncontent-length: {}\r\nconnection: close\r\naccess-control-allow-origin: *\r\n\r\n",
        out.len()
    );
    stream.write_all(resp.as_bytes()).await?;
    stream.write_all(&out).await?;
    Ok(())
}

fn find_subslice(hay: &[u8], needle: &[u8]) -> Option<usize> {
    hay.windows(needle.len()).position(|w| w == needle)
}

fn json_resp(status: &str, v: serde_json::Value) -> (String, String, Vec<u8>) {
    (status.to_string(), "application/json".into(), serde_json::to_vec(&v).unwrap_or_default())
}

fn err(msg: impl Into<String>) -> (String, String, Vec<u8>) {
    json_resp("400 Bad Request", serde_json::json!({"error": msg.into()}))
}

fn ok(v: serde_json::Value) -> (String, String, Vec<u8>) {
    json_resp("200 OK", v)
}

// ---- router ------------------------------------------------------------------

async fn route(method: &str, target: &str, body: &[u8]) -> (String, String, Vec<u8>) {
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    let q: HashMap<String, String> = query
        .split('&')
        .filter_map(|kv| kv.split_once('=').map(|(k, v)| (k.to_string(), url_decode(v))))
        .collect();
    let segs: Vec<&str> = path.split('/').filter(|s| !s.is_empty()).collect();
    let jbody = || serde_json::from_slice::<serde_json::Value>(body).unwrap_or(serde_json::json!({}));

    match (method, segs.as_slice()) {
        ("GET", []) => (
            "200 OK".into(),
            "text/html; charset=utf-8".into(),
            INDEX_HTML.as_bytes().to_vec(),
        ),
        ("GET", ["themes", "index.json"]) => (
            "200 OK".into(),
            "application/json".into(),
            THEME_INDEX.as_bytes().to_vec(),
        ),
        ("GET", ["themes", file]) => {
            let id = file.strip_suffix(".css").and_then(theme_css);
            match id {
                Some(css) => ("200 OK".into(), "text/css".into(), css.as_bytes().to_vec()),
                None => ("404 Not Found".into(), "text/plain".into(), b"nope".to_vec()),
            }
        }
        ("GET", ["api", "bots"]) => ok(bots_json()),
        ("GET", ["api", "poll"]) => {
            let id: Option<usize> = q.get("bot").and_then(|v| v.parse().ok());
            let after: u64 = q.get("after").and_then(|v| v.parse().ok()).unwrap_or(0);
            let name = id.and_then(cfg_by_id).map(|c| c.name);
            let logs: Vec<serde_json::Value> = LOGS
                .get_or_init(|| Mutex::new(VecDeque::new()))
                .lock()
                .unwrap()
                .iter()
                .filter(|l| l.seq > after && name.as_ref().map(|n| &l.bot == n).unwrap_or(true))
                .map(|l| serde_json::json!({"seq": l.seq, "bot": l.bot, "type": l.kind, "msg": l.msg, "time": l.time}))
                .collect();
            let state = id.and_then(|i| {
                cfg_by_id(i).map(|c| {
                    let mut b = bot_json(i, &c);
                    b.as_object_mut().map(|o| o.insert("id".into(), serde_json::json!(i)));
                    serde_json::json!({"id": i, "status": b.get("status").cloned().unwrap_or(serde_json::json!({}))})
                })
            });
            ok(serde_json::json!({"bots": bots_json(), "logs": logs, "state": state, "version": crate::build_version()}))
        }
        ("POST", ["api", "bots"]) => add_bot(jbody()).await,
        ("DELETE", ["api", "bots", id]) => match id.parse::<usize>() {
            Ok(i) => del_bot(i).await,
            Err(_) => err("bad id"),
        },
        ("POST", ["api", "bots", id, action]) => {
            let Ok(i) = id.parse::<usize>() else { return err("bad id") };
            match *action {
                "start" => start_bot(i).await,
                "stop" => stop_bot(i).await,
                "toggle" => toggle_bot(i, jbody()),
                "command" => command_bot(i, jbody()),
                "captcha" => captcha_bot(i, jbody()),
                "nettest" => {
                    let Some(c) = cfg_by_id(i) else { return err("no such bot") };
                    tokio::spawn(nettest(c.name.clone(), c.host.clone()));
                    ok(serde_json::json!({"ok": true}))
                }
                // CI-only: flip the needs-human flag so the emulator test can
                // exercise the captcha banner + its dismiss X without a real
                // captcha server. Enabled only with WEBUI_TEST=1.
                "test-human" => {
                    if std::env::var("WEBUI_TEST").ok().as_deref() == Some("1") {
                        let Some(c) = cfg_by_id(i) else { return err("no such bot") };
                        let on = jbody().get("on").and_then(|v| v.as_bool()).unwrap_or(true);
                        set_needs_human(&c.name, on);
                        ok(serde_json::json!({"ok": true, "needsHuman": on}))
                    } else {
                        err("test endpoints disabled")
                    }
                }
                _ => err("unknown action"),
            }
        }
        ("PATCH", ["api", "bots", id]) => match id.parse::<usize>() {
            Ok(i) => patch_bot(i, jbody()),
            Err(_) => err("bad id"),
        },
        ("POST", ["api", "bots", id, "inv", op]) => match id.parse::<usize>() {
            Ok(i) => inv_op(i, op, jbody()).await,
            Err(_) => err("bad id"),
        },
        ("GET", ["api", "bots", id, "chat"]) => match id.parse::<usize>() {
            Ok(i) => chat_history(i, &q),
            Err(_) => err("bad id"),
        },
        ("GET", ["api", "bots", id, "waypoints"]) => list_field(*id, "waypoints"),
        ("PUT", ["api", "bots", id, "waypoints"]) => put_field(*id, "waypoints", jbody()),
        ("GET", ["api", "bots", id, "saved"]) => list_field(*id, "saved"),
        ("PUT", ["api", "bots", id, "saved"]) => put_field(*id, "saved", jbody()),
        ("GET", ["api", "bots", id, "mapdata"]) => match id.parse::<usize>() {
            Ok(i) => mapdata(i, &q),
            Err(_) => err("bad id"),
        },
        ("GET", ["api", "official-macros"]) => ok(serde_json::json!([
            {"label": "Anti-AFK jump every 60 s", "macro": {"name": "antiafk-jump", "trigger": {"type": "timer", "everySec": 60}, "steps": [{"type": "jump"}]}},
            {"label": "Say hello on join", "macro": {"name": "hello", "trigger": {"type": "join"}, "steps": [{"type": "chat", "text": "hi"}]}},
            {"label": "Auto-reply pong to ping", "macro": {"name": "ping-pong", "trigger": {"type": "chat", "match": "ping"}, "steps": [{"type": "chat", "text": "pong"}]}}
        ])),
        ("GET", ["api", "community-macros"]) => ok(serde_json::json!([])),
        ("POST", ["api", "macros", "export"]) => {
            let b = jbody();
            let m = b.get("macro").cloned().unwrap_or(serde_json::Value::Null);
            let code = base64_encode(serde_json::to_string(&m).unwrap_or_default().as_bytes());
            ok(serde_json::json!({"code": code}))
        }
        ("POST", ["api", "macros", "import"]) => {
            let code = jbody().get("code").and_then(|v| v.as_str()).unwrap_or("").to_string();
            match base64_decode(&code).and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok()) {
                Some(m) if m.get("steps").is_some() => ok(serde_json::json!({"macro": m})),
                _ => err("not a macro share code"),
            }
        }
        ("OPTIONS", _) => ("200 OK".into(), "text/plain".into(), vec![]),
        _ => ("404 Not Found".into(), "application/json".into(), serde_json::to_vec(&serde_json::json!({"error": "not found"})).unwrap()),
    }
}

// ---- bot lifecycle -------------------------------------------------------------

async fn add_bot(v: serde_json::Value) -> (String, String, Vec<u8>) {
    let username = v.get("username").and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
    if username.is_empty() {
        return err("username required");
    }
    let host_in = v.get("host").and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
    let port = v.get("port").and_then(|x| x.as_u64()).unwrap_or(25565);
    let auth = match v.get("auth").and_then(|x| x.as_str()) {
        Some("microsoft") => "microsoft".to_string(),
        _ => "offline".to_string(),
    };
    if auth == "microsoft" && !username.contains('@') {
        return err("for microsoft login the username field must be the account email");
    }
    let host = if host_in.is_empty() || host_in == "10.0.2.2" && port == 0 {
        crate::default_host()
    } else {
        format!("{host_in}:{port}")
    };
    let name = v.get("name").and_then(|x| x.as_str()).filter(|s| !s.is_empty()).unwrap_or(&username).to_string();
    if cfg_index(&name).is_some() {
        return err("a bot with this name already exists");
    }
    {
        let mut b = bots();
        b.push(BotCfg { name: name.clone(), host, username: username.clone(), auth, ..Default::default() });
    }
    persist();
    spawn_bot(&name).await;
    ok(serde_json::json!({"ok": true, "name": name}))
}

async fn del_bot(id: usize) -> (String, String, Vec<u8>) {
    let Some(c) = cfg_by_id(id) else { return err("no such bot") };
    if let Some(bot) = live_bot(&c.name) {
        bot.disconnect();
    }
    crate::mark_stopped(&c.name);
    {
        let mut b = bots();
        b.retain(|x| x.name != c.name);
    }
    persist();
    {
        let reg = crate::CTRL_BOTS.get_or_init(|| Mutex::new(HashMap::new()));
        let mut reg = reg.lock().unwrap();
        reg.remove(&c.name);
        reg.remove(&profile_name(&c.name));
    }
    log_push(&c.name, "system", "bot deleted from the UI");
    ok(serde_json::json!({"ok": true}))
}

/// Spawn a client for a config entry (swarm-joined bots use the swarm, others a
/// standalone ClientBuilder). Safe to call when already running (no-op then).
/// Names with a live session thread. live_bot only sees joined bots, so
/// without this every Start press during a long connect spawned a duplicate
/// session that hung in parallel (seen on the user's phone: repeated
/// "connecting" lines, one per press).
static SPAWNING: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();

async fn spawn_bot(name: &str) {
    if live_bot(name).is_some() {
        return;
    }
    let Some(i) = cfg_index(name) else { return };
    let Some(c) = cfg_by_id(i) else { return };
    if !SPAWNING
        .get_or_init(|| Mutex::new(HashSet::new()))
        .lock()
        .unwrap()
        .insert(c.name.clone())
    {
        return;
    }
    crate::unmark_stopped(&c.name);
    let host = c.host.clone();
    let username = if c.username.is_empty() { c.name.clone() } else { c.username.clone() };
    let auth = c.auth.clone();
    log_push(
        &c.name,
        "system",
        &format!("[*] Connecting to {host} as '{username}' ({auth}) · MC 1.21.4..."),
    );
    let err_name = c.name.clone();
    // start_with_opts' future is not Send (bevy App), so it gets its own
    // thread with a current-thread runtime instead of tokio::spawn.
    let notify = std::sync::Arc::new(tokio::sync::Notify::new());
    RECONNECT
        .get_or_init(|| Mutex::new(HashMap::new()))
        .lock()
        .unwrap()
        .insert(c.name.clone(), notify.clone());
    let done_name = err_name.clone();
    std::thread::spawn(move || {
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .expect("webui bot runtime");
        let local = tokio::task::LocalSet::new();
        local.block_on(&rt, async move {
            let mut attempt: u32 = 0;
            loop {
                // None = the session ended for good (DNS failure, client error).
                // Some(()) = the bot was disconnected (kick, network drop).
                let started = std::time::Instant::now();
                let ended = session(&err_name, &username, &host, &auth, &notify).await;
                let current = RECONNECT
                    .get_or_init(|| Mutex::new(HashMap::new()))
                    .lock()
                    .unwrap()
                    .get(&err_name)
                    .map(|n| std::sync::Arc::ptr_eq(n, &notify))
                    .unwrap_or(false);
                if !ended || !current || crate::is_stopped(&err_name) || cfg_index(&err_name).is_none() {
                    break;
                }
                // A session that lasted a while was a healthy one: start over.
                if started.elapsed() > std::time::Duration::from_secs(60) {
                    attempt = 0;
                }
                attempt += 1;
                if attempt > 20 {
                    log_push(&err_name, "error", "auto-reconnect gave up after 20 tries; press Start to try again");
                    break;
                }
                let wait = (5u64 << attempt.min(4)).min(60);
                log_push(
                    &err_name,
                    "system",
                    &format!("[!] Reconnecting in {wait}s... (attempt #{attempt}/20, press Stop to cancel)"),
                );
                tokio::time::sleep(std::time::Duration::from_secs(wait)).await;
                if crate::is_stopped(&err_name) {
                    break;
                }
                log_push(
                    &err_name,
                    "system",
                    &format!("[*] Connecting to {host} as '{username}' ({auth}) · MC 1.21.4..."),
                );
            }
        });
        SPAWNING
            .get_or_init(|| Mutex::new(HashSet::new()))
            .lock()
            .unwrap()
            .remove(&done_name);
    });
}

/// Disconnect handler hook: wake the bot's UI thread, which reconnects unless
/// the user stopped the bot. Returns false when the bot is not UI-managed.
pub fn request_reconnect(name: &str) -> bool {
    let name = cfg_name(name);
    let n = RECONNECT.get_or_init(|| Mutex::new(HashMap::new())).lock().unwrap().get(&name).cloned();
    match n {
        Some(n) => {
            n.notify_one();
            true
        }
        None => false,
    }
}

static RECONNECT: OnceLock<Mutex<HashMap<String, std::sync::Arc<tokio::sync::Notify>>>> = OnceLock::new();

/// One connect+play session. Returns true when the session ended in a way
/// worth retrying (kick, network drop, a stuck connect, a startup error) and
/// false only when retrying is pointless (bad address).
async fn session(err_name: &str, username: &str, host: &str, auth: &str, notify: &std::sync::Arc<tokio::sync::Notify>) -> bool {
    let account = if auth == "microsoft" {
        log_push(err_name, "system", &format!("msa: signing in with Microsoft account {username}"));
        match crate::msa::ui_account(err_name, username, notify).await {
            Ok(a) => {
                set_profile_name(err_name, &a.username);
                log_push(err_name, "system", &format!("msa: signed in as {}", a.username));
                a
            }
            Err(e) => {
                log_push(err_name, "error", &format!("msa: {e}"));
                return true;
            }
        }
    } else {
        azalea::Account::offline(username)
    };
    // Map cfg name <-> account username for BOTH auth modes: the UI name
    // often differs from the Minecraft name (e.g. "Shaan" vs "Void_Real_Me"),
    // and every name-keyed lookup (live_bot, logs, needsHuman) depends on it.
    set_profile_name(err_name, &account.username);
    // DNS with full visibility: which resolver path answered, SRV or A. On
    // networks that hijack DNS (game hostnames answering with a wrong IP, SRV
    // queries dropped) these lines are the whole diagnosis.
    let Ok(addr) = host.try_into() else {
        log_push(err_name, "error", &format!("bad server address: {host}"));
        return false;
    };
    match tokio::time::timeout(
        std::time::Duration::from_secs(25),
        azalea::protocol::resolver::resolve_address_report(&addr),
    )
    .await
    {
        Ok(Ok(rep)) => {
            for n in &rep.notes {
                log_push(err_name, "system", &format!("dns: {n}"));
            }
            log_push(err_name, "system", &format!("dns: {host} -> {} (via {})", rep.addr, rep.via));
        }
        Ok(Err(e)) => {
            log_push(err_name, "error", &format!("dns: lookup failed for {host}: {e:?} (will retry; try VPN if this stays)"));
            return true;
        }
        Err(_) => {
            log_push(err_name, "error", "dns: lookup timed out after 25s (will retry; try VPN/different network if this stays)");
            return true;
        }
    }
    // Reachability probe: a normal server-list status ping. Shields see
    // ordinary traffic, and the answer proves tcp+handshake health, or says
    // exactly what failed, before the login attempt.
    match tokio::time::timeout(
        std::time::Duration::from_secs(12),
        azalea::ping::ping_server(host),
    )
    .await
    {
        Ok(Ok(st)) => {
            let motd: String = st.description.to_string().replace('\n', " ").chars().take(80).collect();
            log_push(err_name, "system", &format!("ping: server answered (version {}, players {}/{}, motd: {})", st.version.name, st.players.online, st.players.max, motd));
        if !st.version.name.contains("1.21.4") {
            log_push(err_name, "error", &format!("[!] Server lists version '{}'; this build speaks MC 1.21.4 only. Login still works if the server translates versions (ViaVersion), otherwise it will reject.", st.version.name));
        }
        }
        Ok(Err(e)) => {
            log_push(err_name, "error", &format!("ping: no usable answer: {e} (server down, wrong port, or blocked; still trying login)"));
        }
        Err(_) => {
            log_push(err_name, "error", "ping: no answer in 12s (tcp filtered or wrong IP; still trying login)");
        }
    }
    log_push(err_name, "system", "login: connecting and logging in...");
    // start_with_opts never returns while the bot lives, so no timeout may wrap
    // it. The watchdog only acts while the bot has not joined: it warns at
    // 20s, and at 60s it ends the stuck attempt so the reconnect loop starts
    // a fresh one instead of hanging forever.
    let fut = azalea::ClientBuilder::new()
        .set_handler(crate::handle)
        .start_with_opts(account, host, crate::join_opts_from_env());
    tokio::pin!(fut);
    let wd_name = err_name.to_string();
    let started_at = std::time::Instant::now();
    let watchdog = async move {
        tokio::time::sleep(std::time::Duration::from_secs(20)).await;
        if !crate::joined_since(&wd_name, started_at) {
            let n = crate::play_packets(&wd_name);
            let raw = azalea::raw_connection::RAW_AFTER_CONFIG
                .load(std::sync::atomic::Ordering::Relaxed);
            let wr = azalea::raw_connection::WR_AFTER_CONFIG
                .load(std::sync::atomic::Ordering::Relaxed);
            let peek = azalea::raw_connection::FIRST_RAW_AFTER_CONFIG
                .lock()
                .unwrap()
                .clone()
                .map(|(len, b)| format!("; first raw: len={len} bytes={}", b.iter().map(|x| format!("{x:02x}")).collect::<Vec<_>>().join("")))
                .unwrap_or_default();
            log_push(&wd_name, "error", &format!("still connecting after 20s ({n} play packets, {raw} raw reads, {wr} raw writes post-config{peek}): waiting on the server (handshake/login). A stuck attempt restarts itself at 60s"));
        }
        tokio::time::sleep(std::time::Duration::from_secs(40)).await;
        if crate::joined_since(&wd_name, started_at) {
            std::future::pending::<()>().await
        } else {
            let n = crate::play_packets(&wd_name);
            let raw = azalea::raw_connection::RAW_AFTER_CONFIG
                .load(std::sync::atomic::Ordering::Relaxed);
            let wr = azalea::raw_connection::WR_AFTER_CONFIG
                .load(std::sync::atomic::Ordering::Relaxed);
            log_push(&wd_name, "error", &format!("connect attempt stuck for 60s ({n} play packets, {raw} raw reads, {wr} raw writes post-config; server held the connection without finishing login); starting a fresh attempt"));
        }
    };
    tokio::pin!(watchdog);
    tokio::select! {
        r = &mut fut => {
            // Only reachable on a startup error. Those are retryable (server
            // down, refused, reset mid-login); the loop backs off.
            if let Err(e) = &r {
                log_push(err_name, "error", &format!("connect failed: {e:?}"));
            }
            true
        }
        _ = notify.notified() => true,
        _ = &mut watchdog => true,
    }
}

/// One-tap network diagnostic from the Console tab. Logs each step into the
/// bot's console so one screenshot shows the whole picture.
async fn nettest(name: String, host: String) {
    log_push(&name, "system", &format!("net test: checking {host} (the bot is not affected)"));
    match tokio::time::timeout(
        std::time::Duration::from_secs(6),
        tokio::net::TcpStream::connect("1.1.1.1:443"),
    )
    .await
    {
        Ok(Ok(_)) => log_push(&name, "system", "net: internet route ok (connected to 1.1.1.1:443)"),
        Ok(Err(e)) => log_push(&name, "error", &format!("net: cannot connect to 1.1.1.1:443: {e} (no internet route?)")),
        Err(_) => log_push(&name, "error", "net: cannot connect to 1.1.1.1:443 in 6s (no internet route?)"),
    }
    for (label, target) in [("control", "example.com:25565".to_string()), ("server", host.clone())] {
        let Ok(addr) = target.as_str().try_into() else {
            log_push(&name, "error", &format!("dns({label}): bad address {target}"));
            continue;
        };
        match tokio::time::timeout(
            std::time::Duration::from_secs(25),
            azalea::protocol::resolver::resolve_address_report(&addr),
        )
        .await
        {
            Ok(Ok(rep)) => {
                for n in &rep.notes {
                    log_push(&name, "system", &format!("dns({label}): {n}"));
                }
                log_push(&name, "system", &format!("dns({label}): {target} -> {} (via {})", rep.addr, rep.via));
            }
            Ok(Err(e)) => log_push(&name, "error", &format!("dns({label}): lookup failed for {target}: {e:?}")),
            Err(_) => log_push(&name, "error", &format!("dns({label}): lookup timed out for {target}")),
        }
    }
    match tokio::time::timeout(
        std::time::Duration::from_secs(12),
        azalea::ping::ping_server(host.as_str()),
    )
    .await
    {
        Ok(Ok(st)) => {
            let motd: String = st.description.to_string().replace('\n', " ").chars().take(80).collect();
            log_push(&name, "system", &format!("ping: server answered (version {}, players {}/{}, motd: {})", st.version.name, st.players.online, st.players.max, motd));
        }
        Ok(Err(e)) => log_push(&name, "error", &format!("ping: no usable answer: {e}")),
        Err(_) => log_push(&name, "error", "ping: no answer in 12s (tcp filtered or wrong IP)"),
    }
    log_push(&name, "system", "net test: done");
}

async fn start_bot(id: usize) -> (String, String, Vec<u8>) {
    let Some(c) = cfg_by_id(id) else { return err("no such bot") };
    spawn_bot(&c.name).await;
    ok(serde_json::json!({"ok": true}))
}

async fn stop_bot(id: usize) -> (String, String, Vec<u8>) {
    let Some(c) = cfg_by_id(id) else { return err("no such bot") };
    release_all(&c.name);
    if let Some(bot) = live_bot(&c.name) {
        crate::mark_stopped(&c.name);
        bot.disconnect();
        // Drop the registry entry now: azalea does not always emit a
        // Disconnect event for a local disconnect(), and the dead client
        // panics on every status read, which took /api/bots down with it.
        if let Some(m) = crate::CTRL_BOTS.get() {
            let mut reg = m.lock().unwrap();
            reg.remove(&c.name);
            reg.remove(&profile_name(&c.name));
        }
        log_push(&c.name, "system", "stopped from the UI");
        ok(serde_json::json!({"ok": true}))
    } else {
        crate::mark_stopped(&c.name);
        // Not joined yet (connecting / retrying): end that session too.
        request_reconnect(&c.name);
        ok(serde_json::json!({"ok": true, "note": "already stopped"}))
    }
}

fn toggle_bot(id: usize, v: serde_json::Value) -> (String, String, Vec<u8>) {
    let Some(c) = cfg_by_id(id) else { return err("no such bot") };
    let key = v.get("key").and_then(|x| x.as_str()).unwrap_or("").to_string();
    let value = v.get("value").and_then(|x| x.as_bool()).unwrap_or(true);
    {
        let mut b = bots();
        if let Some(cfg) = b.iter_mut().find(|x| x.name == c.name) {
            cfg.toggles.insert(key.clone(), value);
        }
    }
    persist();
    log_push(&c.name, "system", &format!("toggle {key} = {value}"));
    ok(serde_json::json!({"ok": true}))
}

fn patch_bot(id: usize, v: serde_json::Value) -> (String, String, Vec<u8>) {
    let Some(c) = cfg_by_id(id) else { return err("no such bot") };
    // Edit bot: account username and server. Renaming a live bot would orphan
    // its registry entry, so the bot must be stopped first; the host can
    // change any time and applies on the next connect.
    let new_username = v
        .get("username")
        .and_then(|x| x.as_str())
        .map(|x| x.trim().to_string())
        .filter(|x| !x.is_empty());
    let new_name = v
        .get("name")
        .and_then(|x| x.as_str())
        .map(|x| x.trim().to_string())
        .filter(|x| !x.is_empty());
    if let Some(u) = &new_username {
        if *u != c.username {
            if live_bot(&c.name).is_some() {
                return err("stop the bot before changing its username");
            }
            if bots().iter().any(|x| x.name == *u) {
                return err("a bot with this name already exists");
            }
        }
    }
    if let Some(n) = &new_name {
        if *n != c.name {
            if live_bot(&c.name).is_some() {
                return err("stop the bot before renaming it");
            }
            if bots().iter().any(|x| x.name == *n) {
                return err("a bot with this name already exists");
            }
        }
    }
    let new_auth = v
        .get("auth")
        .and_then(|x| x.as_str())
        .map(|a| if a == "microsoft" { "microsoft".to_string() } else { "offline".to_string() });
    if let Some(a) = &new_auth {
        if *a != c.auth && live_bot(&c.name).is_some() {
            return err("stop the bot before changing the login type");
        }
    }
    {
        let mut b = bots();
        if let Some(cfg) = b.iter_mut().find(|x| x.name == c.name) {
            if let Some(a) = &new_auth {
                cfg.auth = a.clone();
            }
            if let Some(u) = &new_username {
                if cfg.name == cfg.username || cfg.name.is_empty() {
                    cfg.name = u.clone();
                }
                cfg.username = u.clone();
            }
            if let Some(n) = &new_name {
                cfg.name = n.clone();
            }
            if let Some(h) = v.get("host").and_then(|x| x.as_str()).map(|x| x.trim().to_string()).filter(|x| !x.is_empty()) {
                cfg.host = h;
            }
            let mut s = cfg.settings.as_object().cloned().unwrap_or_default();
            if let Some(o) = v.as_object() {
                for (k, val) in o {
                    if k == "username" || k == "host" || k == "name" || k == "auth" {
                        continue;
                    }
                    if k == "macros" {
                        // macros apply on next start: write them to the macros file too
                        if let Some(arr) = val.as_array() {
                            if let Ok(path) = std::env::var("MACROS_FILE") {
                                let _ = std::fs::write(&path, serde_json::to_string_pretty(arr).unwrap_or_default());
                            }
                        }
                    }
                    s.insert(k.clone(), val.clone());
                }
            }
            cfg.settings = serde_json::Value::Object(s);
        }
    }
    persist();
    let c = cfg_by_id(id).unwrap_or_default();
    ok(bot_json(id, &c))
}

fn command_bot(id: usize, v: serde_json::Value) -> (String, String, Vec<u8>) {
    let Some(c) = cfg_by_id(id) else { return err("no such bot") };
    let line = v.get("line").and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
    if line.is_empty() {
        return err("empty");
    }
    let Some(mut bot) = live_bot(&c.name) else { return err("bot is not running") };
    if let Some(rest) = line.strip_prefix('.') {
        // .commands: local bot actions instead of server chat
        let mut it = rest.splitn(2, ' ');
        match it.next().unwrap_or("") {
            "help" => return ok(serde_json::json!({"ok": true, "commands": [".help"] })),
            "goto" => {
                let nums: Vec<f64> = it.next().unwrap_or("").split_whitespace().filter_map(|x| x.parse().ok()).collect();
                if nums.len() == 3 {
                    bot.goto(azalea::pathfinder::goals::RadiusGoal {
                pos: azalea::Vec3::new(nums[0], nums[1], nums[2]),
                        radius: 1.5,
                    });
                    return ok(serde_json::json!({"ok": true}));
                }
                return err(".goto x y z");
            }
            "stop" => {
                bot.stop_pathfinding();
                bot.walk(azalea::WalkDirection::None);
                return ok(serde_json::json!({"ok": true}));
            }
            _ => return err("unknown .command (.help)"),
        }
    }
    bot.chat(&line);
    log_push(&c.name, "mc", &format!("> {line}"));
    ok(serde_json::json!({"ok": true}))
}

fn captcha_bot(id: usize, v: serde_json::Value) -> (String, String, Vec<u8>) {
    let Some(c) = cfg_by_id(id) else { return err("no such bot") };
    let answer = v.get("answer").and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
    if answer.is_empty() {
        return err("empty answer");
    }
    let Some(bot) = live_bot(&c.name) else { return err("bot is not running") };
    // The human typed it; the bot only relays the answer to chat, never solves.
    bot.chat(&answer);
    set_needs_human(&c.name, false);
    log_push(&c.name, "system", "captcha answer sent by the human");
    ok(serde_json::json!({"ok": true}))
}

fn chat_history(id: usize, q: &HashMap<String, String>) -> (String, String, Vec<u8>) {
    let Some(c) = cfg_by_id(id) else { return err("no such bot") };
    let limit: usize = q.get("limit").and_then(|v| v.parse().ok()).unwrap_or(300);
    let mut out: Vec<serde_json::Value> = Vec::new();
    if let Ok(dir) = std::env::var("CHAT_LOG_DIR") {
        if let Ok(text) = std::fs::read_to_string(format!("{dir}/{}.log", c.name)) {
            for line in text.lines().rev().take(limit).collect::<Vec<_>>().into_iter().rev() {
                out.push(serde_json::json!({"ts": 0, "line": line}));
            }
        }
    }
    if out.is_empty() {
        let logs = LOGS.get_or_init(|| Mutex::new(VecDeque::new())).lock().unwrap();
        for l in logs.iter().filter(|l| l.bot == c.name && l.kind == "chat") {
            out.push(serde_json::json!({"ts": 0, "line": format!("{} {}", l.time, l.msg)}));
        }
    }
    ok(serde_json::Value::Array(out))
}

fn list_field(id: &str, field: &str) -> (String, String, Vec<u8>) {
    let Ok(i) = id.parse::<usize>() else { return err("bad id") };
    let Some(c) = cfg_by_id(i) else { return err("no such bot") };
    match field {
        "waypoints" => ok(serde_json::Value::Array(c.waypoints)),
        "saved" => ok(serde_json::Value::Array(c.saved.into_iter().map(serde_json::Value::String).collect())),
        _ => err("unknown"),
    }
}

fn put_field(id: &str, field: &str, v: serde_json::Value) -> (String, String, Vec<u8>) {
    let Ok(i) = id.parse::<usize>() else { return err("bad id") };
    let Some(c) = cfg_by_id(i) else { return err("no such bot") };
    {
        let mut b = bots();
        if let Some(cfg) = b.iter_mut().find(|x| x.name == c.name) {
            match field {
                "waypoints" => cfg.waypoints = v.get("waypoints").and_then(|x| x.as_array()).cloned().unwrap_or_default(),
                "saved" => {
                    cfg.saved = v
                        .get("messages")
                        .and_then(|x| x.as_array())
                        .map(|a| a.iter().filter_map(|m| m.as_str().map(|s| s.to_string())).collect())
                        .unwrap_or_default()
                }
                _ => {}
            }
        }
    }
    persist();
    list_field(id, field)
}

fn mapdata(id: usize, q: &HashMap<String, String>) -> (String, String, Vec<u8>) {
    let Some(_c) = cfg_by_id(id) else { return err("no such bot") };
    let Some(map_id) = q.get("id").and_then(|v| v.parse::<u32>().ok()) else { return err("id required") };
    let maps = MAPS.get_or_init(|| Mutex::new(HashMap::new())).lock().unwrap();
    match maps.get(&map_id) {
        Some(colors) => ok(serde_json::json!({"mapId": map_id, "colors": colors})),
        None => err("no data for this map yet"),
    }
}

// ---- inventory / control ops ---------------------------------------------------

fn release_all(name: &str) {
    if let Some(mut bot) = live_bot(name) {
        bot.walk(azalea::WalkDirection::None);
        bot.set_jumping(false);
    }
    HELD.get_or_init(|| Mutex::new(HashSet::new())).lock().unwrap().retain(|k| !k.starts_with(&format!("{name}/")));
    SNEAK_HELD.get_or_init(|| Mutex::new(HashSet::new())).lock().unwrap().remove(name);
    if let Some(h) = CLICKERS.get_or_init(|| Mutex::new(HashMap::new())).lock().unwrap().remove(name) {
        h.abort();
    }
    if let Some(h) = FOLLOWS.get_or_init(|| Mutex::new(HashMap::new())).lock().unwrap().remove(name) {
        h.abort();
    }
}

fn inv_items_json(bot: &Client) -> serde_json::Value {
    let inv = bot.component::<azalea::inventory::Inventory>();
    let menu = inv.inventory_menu.clone();
    let slots = menu.slots();
    let mut items = Vec::new();
    for (i, st) in slots.iter().enumerate() {
        if let Some(mut j) = crate::stack_json(i, st) {
            let name = j.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let item = j.get("item").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let count = j.get("count").and_then(|v| v.as_i64()).unwrap_or(1);
            let lore = j.get("lore").cloned().unwrap_or(serde_json::json!([]));
            j = serde_json::json!({"slot": i, "name": item, "label": name, "count": count, "lore": lore});
            items.push(j);
        }
    }
    let armor_item = |idx: usize| -> serde_json::Value {
        slots
            .get(idx)
            .and_then(|st| crate::stack_json(idx, st))
            .map(|j| serde_json::json!({"slot": idx, "name": j.get("item").cloned().unwrap_or_default(), "label": j.get("name").cloned().unwrap_or_default(), "count": j.get("count").cloned().unwrap_or(serde_json::json!(1)), "lore": j.get("lore").cloned().unwrap_or(serde_json::json!([]))}))
            .unwrap_or(serde_json::Value::Null)
    };
    serde_json::json!({
        "items": items,
        "armor": {"head": armor_item(5), "torso": armor_item(6), "legs": armor_item(7), "feet": armor_item(8), "offhand": armor_item(45)},
        "held": inv.selected_hotbar_slot,
    })
}

fn window_json(bot: &Client) -> serde_json::Value {
    let Some(h) = bot.get_open_container() else {
        return serde_json::Value::Null;
    };
    let clen = h.contents().map(|c| c.len()).unwrap_or(0);
    let Some(menu) = h.menu() else {
        return serde_json::Value::Null;
    };
    let slots = menu.slots();
    let items: Vec<serde_json::Value> = slots
        .iter()
        .enumerate()
        .filter_map(|(i, st)| {
            crate::stack_json(i, st).map(|j| {
                serde_json::json!({"slot": i, "name": j.get("item").cloned().unwrap_or_default(), "label": j.get("name").cloned().unwrap_or_default(), "count": j.get("count").cloned().unwrap_or(serde_json::json!(1)), "lore": j.get("lore").cloned().unwrap_or(serde_json::json!([]))})
            })
        })
        .collect();
    let title = crate::win_title(&bot.profile.name);
    let mtype = format!("{:?}", h.id());
    serde_json::json!({"title": title, "type": mtype, "slots": items, "inventoryStart": clen})
}

async fn inv_op(id: usize, op: &str, v: serde_json::Value) -> (String, String, Vec<u8>) {
    let Some(c) = cfg_by_id(id) else { return err("no such bot") };
    let Some(mut bot) = live_bot(&c.name) else { return err("bot is not running") };
    match op {
        "inventory" => ok(inv_items_json(&bot)),
        "window" => ok(window_json(&bot)),
        "position" => {
            let p = bot.position();
            ok(serde_json::json!({"x": (p.x * 10.0).round() / 10.0, "y": (p.y * 10.0).round() / 10.0, "z": (p.z * 10.0).round() / 10.0}))
        }
        "click" => {
            let slot = v.get("slot").and_then(|x| x.as_u64()).unwrap_or(0) as u16;
            let button = v.get("button").and_then(|x| x.as_u64()).unwrap_or(0) as u8;
            let mode = v.get("mode").and_then(|x| x.as_u64()).unwrap_or(0) as u8;
            let cop: ClickOperation = match (mode, button) {
                (0, 0) => PickupClick::Left { slot: Some(slot) }.into(),
                (0, 1) => PickupClick::Right { slot: Some(slot) }.into(),
                (1, 0) => QuickMoveClick::Left { slot }.into(),
                (1, 1) => QuickMoveClick::Right { slot }.into(),
                (2, hb) => SwapClick { source_slot: slot, target_slot: hb }.into(),
                (4, 0) => ThrowClick::Single { slot }.into(),
                (4, 1) => ThrowClick::All { slot }.into(),
                _ => return err("bad click mode/button"),
            };
            if let Some(h) = bot.get_open_container() {
                h.click(cop);
                tokio::time::sleep(std::time::Duration::from_millis(400)).await;
                ok(window_json(&bot))
            } else if let Some(inv) = bot.open_inventory() {
                inv.click(cop);
                tokio::time::sleep(std::time::Duration::from_millis(400)).await;
                ok(inv_items_json(&bot))
            } else {
                err("no inventory")
            }
        }
        "hotbar" => {
            let slot = v.get("slot").and_then(|x| x.as_u64()).unwrap_or(0).min(8) as u8;
            let entity = bot.entity;
            bot.ecs.lock().send_event(azalea::inventory::SetSelectedHotbarSlotEvent { entity, slot });
            tokio::time::sleep(std::time::Duration::from_millis(200)).await;
            ok(inv_items_json(&bot))
        }
        "equip" => {
            // destination "hand": swap the picked inventory slot into the held hotbar slot
            let slot = v.get("slot").and_then(|x| x.as_u64()).unwrap_or(0) as u16;
            let held = bot.component::<azalea::inventory::Inventory>().selected_hotbar_slot;
            if let Some(inv) = bot.open_inventory() {
                inv.click(SwapClick { source_slot: slot, target_slot: held });
                tokio::time::sleep(std::time::Duration::from_millis(400)).await;
                ok(inv_items_json(&bot))
            } else {
                err("no inventory")
            }
        }
        "drop" => {
            let slot = v.get("slot").and_then(|x| x.as_u64()).unwrap_or(0) as u16;
            if let Some(inv) = bot.open_inventory() {
                inv.click(ThrowClick::All { slot });
                tokio::time::sleep(std::time::Duration::from_millis(400)).await;
                ok(inv_items_json(&bot))
            } else {
                err("no inventory")
            }
        }
        "dropHeld" => {
            if let Some(inv) = bot.open_inventory() {
                let held = bot
                    .component::<azalea::inventory::Inventory>()
                    .selected_hotbar_slot as u16;
                inv.click(ThrowClick::All { slot: 36 + held });
                tokio::time::sleep(std::time::Duration::from_millis(400)).await;
                ok(inv_items_json(&bot))
            } else {
                err("no inventory")
            }
        }
        "useItem" => {
            let it = v.get("item").and_then(|x| x.as_str()).map(|s| s.to_string());
            let used = crate::do_use_item(&mut bot, it.as_deref()).await;
            ok(serde_json::json!({"ok": used}))
        }
        "closeWindow" => {
            if let Some(h) = bot.get_open_container() {
                h.close();
            }
            ok(serde_json::json!({"ok": true}))
        }
        "openChest" => open_chest(bot.clone()).await,
        "minimap" => minimap(&bot, &v),
        "goto" => {
            let x = v.get("x").and_then(|x| x.as_f64());
            let y = v.get("y").and_then(|x| x.as_f64());
            let z = v.get("z").and_then(|x| x.as_f64());
            let (Some(x), Some(y), Some(z)) = (x, y, z) else { return err("x y z required") };
            bot.goto(azalea::pathfinder::goals::RadiusGoal {
                pos: azalea::Vec3::new(x, y, z),
                radius: 1.5,
            });
            ok(serde_json::json!({"ok": true}))
        }
        "stopGoto" => {
            release_all(&c.name);
            bot.stop_pathfinding();
            ok(serde_json::json!({"ok": true}))
        }
        "control" => control_key(&c.name, &mut bot, &v),
        "mouse" => {
            let button = v.get("button").and_then(|x| x.as_str()).unwrap_or("left");
            if button == "right" {
                crate::do_use_item(&mut bot, None).await;
            } else {
                crate::click_left(&mut bot).await;
            }
            ok(serde_json::json!({"ok": true}))
        }
        "lookDelta" => {
            let dx = v.get("dx").and_then(|x| x.as_f64()).unwrap_or(0.0) as f32;
            let dy = v.get("dy").and_then(|x| x.as_f64()).unwrap_or(0.0) as f32;
            let (yaw, pitch) = bot.direction();
            bot.set_direction(yaw + dx, (pitch + dy).clamp(-90.0, 90.0));
            ok(serde_json::json!({"ok": true}))
        }
        "players" => {
            let tab = bot.tab_list();
            let me = bot.position();
            let mut players: Vec<serde_json::Value> = Vec::new();
            for (_uuid, info) in tab.iter() {
                if crate::own_name(&info.profile.name) {
                    continue;
                }
                players.push(serde_json::json!({"name": info.profile.name, "dist": serde_json::Value::Null}));
            }
            let _ = me;
            ok(serde_json::json!({"players": players}))
        }
        "follow" => follow_op(&c.name, bot, &v),
        "macroRun" => {
            let name = v.get("name").and_then(|x| x.as_str()).unwrap_or("");
            let m = crate::tmacros().iter().find(|m| m.get("name").and_then(|x| x.as_str()) == Some(name)).cloned();
            match m {
                Some(m) => {
                    crate::tmacro_spawn(bot.clone(), m);
                    ok(serde_json::json!({"ok": true}))
                }
                None => err("no macro with this name"),
            }
        }
        "clickStart" => {
            let cps = v.get("cps").and_then(|x| x.as_u64()).unwrap_or(5).clamp(1, 20);
            let button = v.get("button").and_then(|x| x.as_str()).unwrap_or("left").to_string();
            let name = c.name.clone();
            let mut b = bot.clone();
            let task = tokio::spawn(async move {
                loop {
                    if button == "right" {
                        crate::do_use_item(&mut b, None).await;
                    } else {
                        crate::click_left(&mut b).await;
                    }
                    tokio::time::sleep(std::time::Duration::from_millis(1000 / cps)).await;
                }
            });
            CLICKERS
                .get_or_init(|| Mutex::new(HashMap::new()))
                .lock()
                .unwrap()
                .insert(name, task.abort_handle());
            ok(serde_json::json!({"button": v.get("button").and_then(|x| x.as_str()).unwrap_or("left"), "cps": cps}))
        }
        "clickStop" => {
            if let Some(h) = CLICKERS.get_or_init(|| Mutex::new(HashMap::new())).lock().unwrap().remove(&c.name) {
                h.abort();
            }
            ok(serde_json::json!({"ok": true}))
        }
        "schematic" => err("schematic export is not implemented on the Rust track yet"),
        "tracers" => err("tracers are not implemented on the Rust track yet"),
        "openVillager" => err("villager trading from the UI is not implemented on the Rust track yet"),
        "trade" => err("villager trading from the UI is not implemented on the Rust track yet"),
        _ => err("unknown op"),
    }
}

fn control_key(name: &str, bot: &mut Client, v: &serde_json::Value) -> (String, String, Vec<u8>) {
    let key = v.get("key").and_then(|x| x.as_str()).unwrap_or("");
    let on = v.get("on").and_then(|x| x.as_bool()).unwrap_or(false);
    let held = HELD.get_or_init(|| Mutex::new(HashSet::new()));
    let k = format!("{name}/{key}");
    match key {
        "forward" | "back" | "left" | "right" => {
            let dir = match key {
                "forward" => azalea::WalkDirection::Forward,
                "back" => azalea::WalkDirection::Backward,
                "left" => azalea::WalkDirection::Left,
                _ => azalea::WalkDirection::Right,
            };
            if on {
                held.lock().unwrap().insert(k);
                bot.walk(dir);
            } else {
                held.lock().unwrap().remove(&k);
                bot.walk(azalea::WalkDirection::None);
            }
        }
        "jump" => bot.set_jumping(on),
        "sprint" => {
            if on {
                held.lock().unwrap().insert(k);
                bot.sprint(azalea::SprintDirection::Forward);
            } else {
                held.lock().unwrap().remove(&k);
                bot.walk(azalea::WalkDirection::None);
            }
        }
        "sneak" => {
            let set = SNEAK_HELD.get_or_init(|| Mutex::new(HashSet::new()));
            if on {
                if set.lock().unwrap().insert(name.to_string()) {
                    let b = bot.clone();
                    let n = name.to_string();
                    tokio::spawn(async move {
                        use azalea::protocol::packets::game::s_player_input::ServerboundPlayerInput;
                        while SNEAK_HELD.get().unwrap().lock().unwrap().contains(&n) {
                            let _ = b.write_packet(ServerboundPlayerInput {
                                forward: false, backward: false, left: false, right: false,
                                jump: false, shift: true, sprint: false,
                            });
                            tokio::time::sleep(std::time::Duration::from_millis(100)).await;
                        }
                        let _ = b.write_packet(ServerboundPlayerInput {
                            forward: false, backward: false, left: false, right: false,
                            jump: false, shift: false, sprint: false,
                        });
                    });
                }
            } else {
                set.lock().unwrap().remove(name);
            }
        }
        _ => return err("unknown key"),
    }
    ok(serde_json::json!({"ok": true}))
}

fn follow_op(name: &str, bot: Client, v: &serde_json::Value) -> (String, String, Vec<u8>) {
    if v.get("stop").and_then(|x| x.as_bool()).unwrap_or(false) {
        if let Some(h) = FOLLOWS.get_or_init(|| Mutex::new(HashMap::new())).lock().unwrap().remove(name) {
            h.abort();
        }
        bot.stop_pathfinding();
        return ok(serde_json::json!({"ok": true}));
    }
    let target_name = v.get("name").and_then(|x| x.as_str()).unwrap_or("").to_string();
    if target_name.is_empty() {
        return err("name required");
    }
    let n = name.to_string();
    let task = tokio::spawn(async move {
        loop {
            // re-path to the nearest matching player every second
            let me = bot.position();
            let inst = bot.component::<azalea::world::InstanceName>();
            let mut best: Option<azalea::Vec3> = None;
            let mut best_d = f64::INFINITY;
            {
                let mut ecs = bot.ecs.lock();
                let mut q = ecs.query_filtered::<(&azalea::entity::Position, &azalea::world::InstanceName, &azalea::entity::EntityKind), (
                    azalea::ecs::query::Without<azalea::entity::LocalEntity>,
                    azalea::ecs::query::Without<azalea::entity::Dead>,
                )>();
                for (pos, i, kind) in q.iter(&ecs) {
                    if i != &inst || kind.0 != azalea::registry::EntityKind::Player {
                        continue;
                    }
                    let d = me.distance_to(pos);
                    if d < best_d {
                        best_d = d;
                        best = Some(**pos);
                    }
                }
            }
            if let Some(p) = best {
                bot.goto(azalea::pathfinder::goals::RadiusGoal {
                pos: azalea::Vec3::new(p.x, p.y, p.z),
                    radius: 2.0,
                });
            }
            tokio::time::sleep(std::time::Duration::from_secs(1)).await;
        }
    });
    FOLLOWS
        .get_or_init(|| Mutex::new(HashMap::new()))
        .lock()
        .unwrap()
        .insert(n, task.abort_handle());
    ok(serde_json::json!({"following": target_name}))
}

async fn open_chest(mut bot: Client) -> (String, String, Vec<u8>) {
    let mut found = None;
    for _ in 0..3 {
        found = bot
            .world()
            .read()
            .find_block(bot.position(), &azalea::registry::Block::Chest.into());
        if found.is_some() {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_secs(1)).await;
    }
    let Some(pos) = found else { return err("no chest nearby") };
    let opened = bot.open_container_at(pos).await;
    match opened {
        Some(_) => {
            tokio::time::sleep(std::time::Duration::from_millis(400)).await;
            ok(window_json(&bot))
        }
        None => err("could not open the chest"),
    }
}

fn minimap(bot: &Client, v: &serde_json::Value) -> (String, String, Vec<u8>) {
    let radius: i32 = v.get("radius").and_then(|x| x.as_i64()).unwrap_or(20).clamp(5, 40) as i32;
    let pos = bot.position();
    let (cx, cy, cz) = (pos.x.floor() as i32, pos.y.floor() as i32, pos.z.floor() as i32);
    let (yaw, _) = bot.direction();
    let mut rows: Vec<Vec<String>> = Vec::new();
    {
        let world = bot.world();
        let world = world.read();
        for dz in -radius..=radius {
            let mut row: Vec<String> = Vec::new();
            for dx in -radius..=radius {
                let x = cx + dx;
                let z = cz + dz;
                let mut cell = String::new();
                // scan down for the first solid block
                let mut y = cy + 8;
                while y > cy - 24 {
                    if let Some(state) = world.get_block_state(&azalea::BlockPos::new(x, y, z)) {
                        if state != azalea::blocks::BlockState::AIR {
                            let b = azalea::registry::Block::from(state);
                            let name = crate::block_snake(&b);
                            if name != "air" && !name.ends_with("_air") {
                                cell = format!("{name}@{y}");
                                break;
                            }
                        }
                    } else {
                        break; // chunk not loaded
                    }
                    y -= 1;
                }
                row.push(cell);
            }
            rows.push(row);
        }
    }
    // entities: players yellow, monsters red (typed for the JS)
    let inst = bot.component::<azalea::world::InstanceName>();
    let mut entities: Vec<serde_json::Value> = Vec::new();
    {
        let mut ecs = bot.ecs.lock();
        let mut q = ecs.query_filtered::<(&azalea::entity::Position, &azalea::world::InstanceName, &azalea::entity::EntityKind, Option<&azalea::entity::metadata::AbstractMonster>), (
            azalea::ecs::query::Without<azalea::entity::LocalEntity>,
            azalea::ecs::query::Without<azalea::entity::Dead>,
        )>();
        for (epos, i, kind, monster) in q.iter(&ecs) {
            if i != &inst {
                continue;
            }
            let (dx, dz) = (epos.x - pos.x, epos.z - pos.z);
            if dx.abs() > radius as f64 || dz.abs() > radius as f64 {
                continue;
            }
            let t = if kind.0 == azalea::registry::EntityKind::Player {
                "player"
            } else if monster.is_some() {
                "hostile"
            } else {
                "passive"
            };
            entities.push(serde_json::json!({"type": t, "dx": dx, "dz": dz}));
        }
    }
    ok(serde_json::json!({
        "center": {"x": cx, "y": cy, "z": cz},
        "radius": radius,
        "yaw": yaw,
        "rows": rows,
        "entities": entities,
    }))
}

// ---- small helpers --------------------------------------------------------------

fn url_decode(s: &str) -> String {
    let mut out = Vec::new();
    let b = s.as_bytes();
    let mut i = 0;
    while i < b.len() {
        match b[i] {
            b'%' if i + 2 < b.len() => {
                let h = u8::from_str_radix(&String::from_utf8_lossy(&b[i + 1..i + 3]), 16).unwrap_or(b'?');
                out.push(h);
                i += 3;
            }
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            c => {
                out.push(c);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).to_string()
}

const B64: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

fn base64_encode(data: &[u8]) -> String {
    let mut out = String::new();
    for chunk in data.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = *chunk.get(1).unwrap_or(&0) as u32;
        let b2 = *chunk.get(2).unwrap_or(&0) as u32;
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(B64[(n >> 18) as usize & 63] as char);
        out.push(B64[(n >> 12) as usize & 63] as char);
        if chunk.len() > 1 {
            out.push(B64[(n >> 6) as usize & 63] as char);
        }
        if chunk.len() > 2 {
            out.push(B64[n as usize & 63] as char);
        }
    }
    out
}

fn base64_decode(s: &str) -> Option<Vec<u8>> {
    let mut vals = Vec::new();
    for c in s.bytes() {
        let v = B64.iter().position(|&x| x == c)? as u32;
        vals.push(v);
    }
    let mut out = Vec::new();
    for chunk in vals.chunks(4) {
        let n = chunk.iter().fold(0u32, |a, v| (a << 6) | v);
        let bytes = [(n >> 16) as u8, (n >> 8) as u8, n as u8];
        let take = chunk.len().saturating_sub(1);
        out.extend_from_slice(&bytes[..take.max(1).min(3)]);
    }
    Some(out)
}
