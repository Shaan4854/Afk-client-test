// Spike: N azalea bots in one process (swarm) join a local offline Paper, say hello, then idle.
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
        .start(host.as_str())
        .await;
    eprintln!("swarm ended: {:?}", r.err());
}

async fn handle(bot: Client, event: Event, _s: State) -> anyhow::Result<()> {
    if let Event::Login = event {
        bot.chat(&format!("hello from rust bot {}", bot.profile.name));
    }
    Ok(())
}

async fn swarm_handle(_swarm: Swarm, _event: SwarmEvent, _s: SwarmState) -> anyhow::Result<()> {
    Ok(())
}
