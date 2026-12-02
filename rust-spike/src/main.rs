// N azalea bots in one process (swarm) join a local offline Paper, say hello, then idle.
// Env flags:
//   RECONNECT=1    auto-reconnect with backoff after a disconnect (B3)
//   ANTIAFK=1      periodic movement so the bot is not idle-kicked (B4)
//   ANTIAFK_SECS   anti-AFK interval in seconds (default 45)
//   CAPTCHA_PARK=1 verification mode (B5): never chat (a chat line could be
//                  read as a captcha answer), log a park line when a captcha
//                  prompt arrives, and never auto-reconnect after the kick
//   PROXY=ip:port  route every bot's server connection through this SOCKS5
//                  proxy (F1). Reconnects keep the proxy (JoinOpts persists).
//   WEBHOOK_URL    POST Discord-style JSON alerts: joined, disconnected,
//                  captcha-parked, stop-condition logout. Rate limited to one
//                  per second (F2). Tested against a local receiver only.
//   STOP_ON_HIT=1  log out on any health loss and stay logged out (F3)
//   STOP_ON_PLAYER=1  log out when a player outside our swarm appears (F3)
//   BOT_PREFIX     bot name prefix, default "rs" (so a second process can be
//                  given distinct names in tests)
use azalea::prelude::*;
use azalea::swarm::prelude::*;
use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, OnceLock};

#[derive(Default, Clone, Component)]
struct State {}

#[derive(Default, Clone, Resource)]
struct SwarmState {}

static WEBHOOK_TX: OnceLock<tokio::sync::mpsc::UnboundedSender<String>> = OnceLock::new();
static OWN_NAMES: OnceLock<HashSet<String>> = OnceLock::new();
static LAST_HEALTH: OnceLock<Mutex<HashMap<String, f32>>> = OnceLock::new();
static STOPPED: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();

fn alert(msg: String) {
    eprintln!("alert: {msg}");
    if let Some(tx) = WEBHOOK_TX.get() {
        let _ = tx.send(msg);
    }
}

fn mark_stopped(name: &str) {
    STOPPED
        .get_or_init(|| Mutex::new(HashSet::new()))
        .lock()
        .unwrap()
        .insert(name.to_string());
}

fn is_stopped(name: &str) -> bool {
    STOPPED
        .get_or_init(|| Mutex::new(HashSet::new()))
        .lock()
        .unwrap()
        .contains(name)
}

async fn webhook_consumer(url: String, mut rx: tokio::sync::mpsc::UnboundedReceiver<String>) {
    let client = reqwest::Client::new();
    let mut last = std::time::Instant::now() - std::time::Duration::from_secs(2);
    while let Some(msg) = rx.recv().await {
        let wait = std::time::Duration::from_secs(1).saturating_sub(last.elapsed());
        if !wait.is_zero() {
            tokio::time::sleep(wait).await;
        }
        let body = serde_json::json!({"content": msg, "username": "rust-afk"});
        let _ = client.post(&url).json(&body).send().await;
        last = std::time::Instant::now();
    }
}

#[tokio::main]
async fn main() {
    let n: usize = std::env::args().nth(1).and_then(|s| s.parse().ok()).unwrap_or(1);
    let host = std::env::args().nth(2).unwrap_or_else(|| "127.0.0.1".into());
    let prefix = std::env::var("BOT_PREFIX").unwrap_or_else(|_| "rs".into());
    let accounts: Vec<Account> = (0..n)
        .map(|i| Account::offline(&format!("{prefix}{i}")))
        .collect();
    OWN_NAMES
        .set(accounts.iter().map(|a| a.username.clone()).collect())
        .ok();
    if let Ok(url) = std::env::var("WEBHOOK_URL") {
        let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
        WEBHOOK_TX.set(tx).ok();
        tokio::spawn(webhook_consumer(url, rx));
    }
    let r = SwarmBuilder::new()
        .add_accounts(accounts)
        .set_handler(handle)
        .set_swarm_handler(swarm_handle)
        .join_delay(std::time::Duration::from_millis(300))
        .start_with_default_opts(host.as_str(), join_opts_from_env())
        .await;
    eprintln!("swarm ended: {:?}", r.err());
}

fn park_mode() -> bool {
    std::env::var("CAPTCHA_PARK").ok().as_deref() == Some("1")
}

fn join_opts_from_env() -> azalea::JoinOpts {
    let mut opts = azalea::JoinOpts::new();
    if let Ok(p) = std::env::var("PROXY") {
        let addr: std::net::SocketAddr = p.parse().expect("PROXY must be ip:port");
        opts = opts.proxy(azalea::protocol::connect::Proxy::new(addr, None));
        eprintln!("proxy: routing server connections through socks5://{addr}");
    }
    opts
}

async fn handle(bot: Client, event: Event, _s: State) -> anyhow::Result<()> {
    match event {
        Event::Login => {
            alert(format!("joined: {}", bot.profile.name));
            if !park_mode() {
                bot.chat(&format!("hello from rust bot {}", bot.profile.name));
            }
            if std::env::var("ANTIAFK").ok().as_deref() == Some("1") {
                tokio::spawn(antiafk_loop(bot));
            }
        }
        Event::Chat(m) => {
            let text = m.message().to_string();
            if park_mode() {
                eprintln!("chat(park): {text}");
                let l = text.to_lowercase();
                if l.contains("captcha")
                    || l.contains("verif")
                    || l.contains("code")
                    || l.contains("displayed on the map")
                    || l.contains("sonar")
                {
                    eprintln!("[Human] Parked: verification challenge detected; waiting for a human");
                    alert(format!("captcha-parked: {}", bot.profile.name));
                }
            }
        }
        Event::AddPlayer(p) => {
            let name = p.profile.name.clone();
            let ours = OWN_NAMES.get().map(|s| s.contains(&name)).unwrap_or(false);
            if !ours && std::env::var("STOP_ON_PLAYER").ok().as_deref() == Some("1") {
                alert(format!(
                    "stop(player): {} logged out because {} appeared",
                    bot.profile.name, name
                ));
                mark_stopped(&bot.profile.name);
                bot.disconnect();
            }
        }
        Event::Tick => {
            if std::env::var("STOP_ON_HIT").ok().as_deref() == Some("1") {
                let name = bot.profile.name.clone();
                if is_stopped(&name) {
                    return Ok(());
                }
                let h = bot.health();
                let map = LAST_HEALTH.get_or_init(|| Mutex::new(HashMap::new()));
                let mut map = map.lock().unwrap();
                let prev = map.insert(name.clone(), h).unwrap_or(h);
                if h < prev - 0.001 {
                    alert(format!(
                        "stop(hit): {name} logged out after losing health ({prev:.1} -> {h:.1})"
                    ));
                    mark_stopped(&name);
                    drop(map);
                    bot.disconnect();
                }
            }
        }
        Event::Death(_) => {
            alert(format!("died: {}", bot.profile.name));
            if std::env::var("STOP_ON_HIT").ok().as_deref() == Some("1") {
                mark_stopped(&bot.profile.name);
            }
        }
        Event::Disconnect(reason) => {
            eprintln!("{} disconnected: {:?}", bot.profile.name, reason);
            alert(format!("disconnected: {} ({:?})", bot.profile.name, reason));
            if park_mode() {
                // Sonar kicks after max-duration; the kick reason is the last
                // verification signal we get, so park on it too.
                let d = format!("{reason:?}").to_lowercase();
                if d.contains("captcha")
                    || d.contains("verif")
                    || d.contains("sonar")
                    || d.contains("logging in")
                    || d.contains("displayed on the map")
                {
                    eprintln!("[Human] Parked: kicked by verification challenge; waiting for a human");
                    alert(format!("captcha-parked: {}", bot.profile.name));
                }
            }
        }
        _ => {}
    }
    Ok(())
}

async fn antiafk_loop(mut bot: Client) {
    let secs: u64 = std::env::var("ANTIAFK_SECS")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(45);
    let mut yaw: f32 = 0.0;
    loop {
        tokio::time::sleep(std::time::Duration::from_secs(secs)).await;
        yaw = (yaw + 90.0) % 360.0;
        bot.set_direction(yaw, 0.0);
        bot.jump();
        bot.walk(azalea::WalkDirection::Forward);
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
        bot.walk(azalea::WalkDirection::None);
    }
}

async fn swarm_handle(swarm: Swarm, event: SwarmEvent, _s: SwarmState) -> anyhow::Result<()> {
    if let SwarmEvent::Disconnect(account, join_opts) = event {
        eprintln!("swarm: {} disconnected", account.username);
        if std::env::var("RECONNECT").ok().as_deref() == Some("1")
            && !park_mode()
            && !is_stopped(&account.username)
        {
            let mut swarm = swarm.clone();
            tokio::spawn(async move {
                swarm
                    .add_and_retry_forever_with_opts(&account, State::default(), &join_opts)
                    .await;
            });
        }
    }
    Ok(())
}
