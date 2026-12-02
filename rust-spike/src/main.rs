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
use azalea::prelude::*;
use azalea::swarm::prelude::*;

#[derive(Default, Clone, Component)]
struct State {}

#[derive(Default, Clone, Resource)]
struct SwarmState {}

#[tokio::main]
async fn main() {
    let n: usize = std::env::args().nth(1).and_then(|s| s.parse().ok()).unwrap_or(1);
    let host = std::env::args().nth(2).unwrap_or_else(|| "127.0.0.1".into());
    let accounts: Vec<Account> = (0..n).map(|i| Account::offline(&format!("rs{i}"))).collect();
    let r = SwarmBuilder::new()
        .add_accounts(accounts)
        .set_handler(handle)
        .set_swarm_handler(swarm_handle)
        .join_delay(std::time::Duration::from_millis(300))
        .start_with_opts(host.as_str(), join_opts_from_env())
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
        opts = opts.server_proxy(azalea::protocol::connect::Proxy::new(addr, None));
        eprintln!("proxy: routing server connections through socks5://{addr}");
    }
    opts
}

async fn handle(bot: Client, event: Event, _s: State) -> anyhow::Result<()> {
    match event {
        Event::Login => {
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
                let l = text.to_lowercase();
                if l.contains("captcha") || l.contains("verif") || l.contains("code") {
                    eprintln!("[Human] Parked: verification challenge detected; waiting for a human");
                }
            }
        }
        Event::Disconnect(reason) => {
            eprintln!("{} disconnected: {:?}", bot.profile.name, reason);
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
        if std::env::var("RECONNECT").ok().as_deref() == Some("1") && !park_mode() {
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
