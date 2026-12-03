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
//   JOIN_CMD       chat/command(s) to send once fully spawned, ';'-separated (F4)
//   SCHEDULE       online window "HH:MM-HH:MM" (system local time): waits for
//                  the window before joining, logs out when it ends, rejoins
//                  when it next opens (F5)
//   SPAM_MESSAGES  '|'-separated messages for the spam timer (F7)
//   SPAM_SECS      spam interval seconds, fixed ("5") or random range ("2-5")
//   CHAT_LOG_DIR   directory for per-bot chat history files (F8, 5000 lines max)
//   GOTO_REL=dx,dy,dz  pathfind to spawn-position + offset after joining (F10)
//   GUI_STEPS="name:Survival;slot:13"  auto GUI join (F12): per step wait for a menu, click the
//                  slot, or the first slot whose custom name/item kind contains the name
//   MACRO_FILE=path  JSON array of steps run once after spawn (F11): {"chat":"text"},
//                  {"wait_ms":n}, {"equip":slot}, {"goto_rel":[dx,dy,dz]}, {"repeat":n,"steps":[...]}
//   MACROS_FILE=path  Node-style trigger macros [{name, trigger:{type:join|timer|chat|death, everySec, match},
//                  steps:[chat{text} wait{sec} set{var,value} if{cond,then,else} repeat{times,steps} jump runMacro{name}]}];
//                  conditions health_below food_below var_equals var_set (+not); {{var}} templating (F11b)
//   MSA_EMAIL=email  Microsoft account sign-in (device code, cached); one bot, online-mode servers
//   INV_DELAY=secs  (default 12) wait before the F6 inventory actions below
//   INV_EQUIP=0..8  select that hotbar slot (F6 equip)
//   INV_DROP_SLOT=n throw the whole stack in player-menu slot n (36 = hotbar 0) (F6 drop)
//   INV_CRAFT=1     2x2 craft: move the hotbar-0 stack into crafting slot 1, shift-click the output (F6 craft)
//   VILLAGER_TRADE=n  open the nearest villager within 5 blocks, pick trade n, shift-click the result (F6 trading)
//   CHEST_TAKE=1    open the nearest chest within 5 blocks and shift-click every stack out (F6 chest)
//   CONTROL=1      JSON-lines control channel (used by the Android app): commands on stdin
//                  {"cmd":"state"}, {"cmd":"click","slot":N,"button":"left|right|shift|shift_right|drop|drop_all|swap","hotbar":0-8},
//                  {"cmd":"close"}, {"cmd":"select","slot":0-8}, {"cmd":"use","item":"compass"},
//                  {"cmd":"chat","text":"/l"}; state lines on stdout "@@STATE {json}"
//                  (window title, every slot with name/count/lore, for the open window or the player inventory)
//   PHYSICS=0      disable client physics (gravity/knockback/collision) for the bots; position
//                  packets still go out. Vendored azalea-physics NoPhysics marker.
//   AUTOEAT=1      eat a hotbar food item when food is below AUTOEAT_BELOW (default 14), 2 s check
//   AUTOCLICK_CPS=1..20  attack the nearest monster within 4 blocks at this
//                  rate, respecting the attack cooldown (F9)
use azalea::ecs::query::{With, Without};
use azalea::entity::{metadata::AbstractMonster, metadata::Health, Dead, LocalEntity, Position};
use azalea::prelude::*;
use azalea::swarm::prelude::*;
use azalea::world::{InstanceName, MinecraftEntityId};
use chrono::{Local, Timelike};
use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, OnceLock};

mod msa;
mod webui;

#[derive(Default, Clone, Component)]
pub(crate) struct State {}

#[derive(Default, Clone, Resource)]
struct SwarmState {}

static WEBHOOK_TX: OnceLock<tokio::sync::mpsc::UnboundedSender<String>> = OnceLock::new();
static OWN_NAMES: OnceLock<HashSet<String>> = OnceLock::new();
static LAST_HEALTH: OnceLock<Mutex<HashMap<String, f32>>> = OnceLock::new();
static STOPPED: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
static SCHED_OFF: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
static SWARM: OnceLock<Swarm> = OnceLock::new();
static ACCOUNTS: OnceLock<Vec<Account>> = OnceLock::new();
static DEFAULT_HOST: OnceLock<String> = OnceLock::new();

fn alert(msg: String) {
    eprintln!("alert: {msg}");
    if let Some(tx) = WEBHOOK_TX.get() {
        let _ = tx.send(msg);
    }
}

pub(crate) fn mark_stopped(name: &str) {
    STOPPED
        .get_or_init(|| Mutex::new(HashSet::new()))
        .lock()
        .unwrap()
        .insert(name.to_string());
}

pub(crate) fn is_stopped(name: &str) -> bool {
    STOPPED
        .get_or_init(|| Mutex::new(HashSet::new()))
        .lock()
        .unwrap()
        .contains(name)
}

pub(crate) fn unmark_stopped(name: &str) {
    STOPPED
        .get_or_init(|| Mutex::new(HashSet::new()))
        .lock()
        .unwrap()
        .remove(name);
}

pub(crate) fn own_name(name: &str) -> bool {
    OWN_NAMES.get().map(|s| s.contains(name)).unwrap_or(false)
}

pub(crate) fn default_host() -> String {
    DEFAULT_HOST.get().cloned().unwrap_or_else(|| "127.0.0.1".into())
}

/// CamelCase registry name -> minecraft block name ("OakLog" -> "oak_log").
pub(crate) fn block_snake(b: &azalea::registry::Block) -> String {
    let d = format!("{:?}", b);
    let mut o = String::new();
    for (i, ch) in d.chars().enumerate() {
        if ch.is_uppercase() && i > 0 {
            o.push('_');
        }
        o.extend(ch.to_lowercase());
    }
    o
}

/// Last opened window title for a bot (empty when none).
pub(crate) fn win_title(name: &str) -> String {
    WIN_TITLE
        .get_or_init(|| Mutex::new(HashMap::new()))
        .lock()
        .unwrap()
        .get(name)
        .cloned()
        .unwrap_or_default()
}

/// Left click like the UI control: aim at the nearest living entity when
/// nothing is under the crosshair, then attack; otherwise just swing.
pub(crate) async fn click_left(bot: &mut Client) {
    use azalea::protocol::packets::game::s_interact::InteractionHand;
    let mut target = entity_at_cursor(bot, 3.5);
    if target.is_none() {
        if let Some((id, p)) = nearest_living(bot, 4.5) {
            bot.look_at(azalea::Vec3::new(p.x, p.y + 0.9, p.z));
            tokio::time::sleep(std::time::Duration::from_millis(250)).await;
            target = Some((id, 0.0, 0.0));
        }
    }
    if let Some((id, _, _)) = target {
        bot.attack(id);
    } else {
        let _ = bot.write_packet(azalea::protocol::packets::game::s_swing::ServerboundSwing {
            hand: InteractionHand::MainHand,
        });
    }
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

fn parse_window(s: &str) -> Option<(u32, u32)> {
    let (a, b) = s.split_once('-')?;
    let parse = |t: &str| -> Option<u32> {
        let (h, m) = t.split_once(':')?;
        Some(h.parse::<u32>().ok()? * 60 + m.parse::<u32>().ok()?)
    };
    Some((parse(a)?, parse(b)?))
}

fn now_minutes() -> u32 {
    let n = Local::now();
    n.hour() * 60 + n.minute()
}

fn in_window(w: (u32, u32), t: u32) -> bool {
    if w.0 <= w.1 {
        t >= w.0 && t < w.1
    } else {
        t >= w.0 || t < w.1
    }
}

fn schedule_window() -> Option<(u32, u32)> {
    std::env::var("SCHEDULE").ok().and_then(|s| parse_window(&s))
}

fn sched_mark_off(name: &str) {
    SCHED_OFF
        .get_or_init(|| Mutex::new(HashSet::new()))
        .lock()
        .unwrap()
        .insert(name.to_string());
}

fn sched_is_off(name: &str) -> bool {
    SCHED_OFF
        .get_or_init(|| Mutex::new(HashSet::new()))
        .lock()
        .unwrap()
        .contains(name)
}

/// Rejoin accounts whose schedule window opened again (F5).
async fn schedule_loop(w: (u32, u32)) {
    loop {
        tokio::time::sleep(std::time::Duration::from_secs(10)).await;
        if !in_window(w, now_minutes()) {
            continue;
        }
        let names: Vec<String> = SCHED_OFF
            .get_or_init(|| Mutex::new(HashSet::new()))
            .lock()
            .unwrap()
            .drain()
            .collect();
        for name in names {
            let Some(accounts) = ACCOUNTS.get() else { break };
            let Some(account) = accounts.iter().find(|a| a.username == name) else {
                continue;
            };
            let Some(swarm) = SWARM.get() else { break };
            if is_stopped(&name) {
                continue;
            }
            eprintln!("schedule: window opened, rejoining {name}");
            let mut swarm = swarm.clone();
            let account = account.clone();
            tokio::spawn(async move {
                swarm
                    .add_and_retry_forever_with_opts(&account, State::default(), &join_opts_from_env())
                    .await;
            });
        }
    }
}

/// Spam timer loop (F7): round-robin messages, fixed or random interval.
async fn spam_loop(bot: Client, messages: Vec<String>, spec: String) {
    let mut i = 0usize;
    loop {
        let secs: u64 = if let Some((a, b)) = spec.split_once('-') {
            let (a, b): (u64, u64) = (a.parse().unwrap_or(5), b.parse().unwrap_or(5));
            let span = b.saturating_sub(a) + 1;
            let jitter = (std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.subsec_nanos() as u64)
                .unwrap_or(0))
                % span;
            a + jitter
        } else {
            spec.parse().unwrap_or(5)
        };
        tokio::time::sleep(std::time::Duration::from_secs(secs)).await;
        if is_stopped(&bot.profile.name) || sched_is_off(&bot.profile.name) {
            return;
        }
        bot.chat(&messages[i % messages.len()]);
        i += 1;
    }
}

/// True when the stack's custom name (display name) or its item kind name
/// contains `name`, case-insensitive. The custom name is the CustomName data
/// component (azalea-inventory components.rs), FormattedText implements Display.
fn item_matches_name(stack: &azalea::inventory::ItemStack, name: &str) -> bool {
    let azalea::inventory::ItemStack::Present(item) = stack else {
        return false;
    };
    let want = name.to_lowercase();
    if let Some(cn) = item
        .components
        .get::<azalea::inventory::components::CustomName>()
    {
        if cn.name.to_string().to_lowercase().contains(&want) {
            return true;
        }
    }
    format!("{:?}", item.kind).to_lowercase().contains(&want)
}

/// Auto GUI join (F12): for each step wait up to 20 s for a server menu to
/// open, then click by slot ("slot:13") or by item name ("name:Survival",
/// matched against the item's custom name or item kind, case-insensitive).
async fn gui_join(bot: Client, spec: String) {
    for step in spec.split(';').map(|s| s.trim()).filter(|s| !s.is_empty()) {
        let mut handle = None;
        for _ in 0..40 {
            if let Some(h) = bot.get_open_container() {
                handle = Some(h);
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(500)).await;
        }
        let Some(h) = handle else {
            eprintln!("gui: no menu opened for step {step}");
            return;
        };
        tokio::time::sleep(std::time::Duration::from_millis(700)).await;
        let contents = h.contents().unwrap_or_default();
        let slot: Option<u16> = if let Some(n) = step.strip_prefix("slot:") {
            n.trim().parse().ok()
        } else if let Some(name) = step.strip_prefix("name:") {
            contents
                .iter()
                .position(|s| item_matches_name(s, name.trim()))
                .map(|i| i as u16)
        } else {
            None
        };
        match slot {
            Some(sl) => {
                h.click(azalea::inventory::operations::PickupClick::Left { slot: Some(sl) });
                eprintln!("gui: clicked slot {sl} ({step})");
            }
            None => {
                eprintln!("gui: step {step} not found");
                return;
            }
        }
        tokio::time::sleep(std::time::Duration::from_millis(1500)).await;
    }
}

/// Macros engine (F11): run a JSON list of steps once. Steps: chat, wait_ms,
/// equip (hotbar slot), goto_rel (relative to the bot's position when the
/// step runs), repeat{n, steps}. Parsed with serde_json::Value, no new deps.
async fn macro_run(mut bot: Client, path: String) {
    let text = match std::fs::read_to_string(&path) {
        Ok(t) => t,
        Err(e) => {
            eprintln!("macro: cannot read {path}: {e}");
            return;
        }
    };
    let steps: serde_json::Value = match serde_json::from_str(&text) {
        Ok(v) => v,
        Err(e) => {
            eprintln!("macro: bad JSON in {path}: {e}");
            return;
        }
    };
    eprintln!("macro: start");
    macro_steps(&mut bot, &steps, 0).await;
    eprintln!("macro: done");
}

fn macro_steps<'a>(
    bot: &'a mut Client,
    steps: &'a serde_json::Value,
    depth: u32,
) -> std::pin::Pin<Box<dyn std::future::Future<Output = ()> + Send + 'a>> {
    Box::pin(async move {
        let Some(list) = steps.as_array() else {
            return;
        };
        for step in list {
            if let Some(t) = step.get("chat").and_then(|v| v.as_str()) {
                bot.chat(t);
                eprintln!("macro: chat {t}");
            } else if let Some(ms) = step.get("wait_ms").and_then(|v| v.as_u64()) {
                tokio::time::sleep(std::time::Duration::from_millis(ms.min(600_000))).await;
            } else if let Some(slot) = step.get("equip").and_then(|v| v.as_u64()) {
                let entity = bot.entity;
                bot.ecs.lock().send_event(azalea::inventory::SetSelectedHotbarSlotEvent {
                    entity,
                    slot: slot.min(8) as u8,
                });
                eprintln!("macro: equip {slot}");
            } else if let Some(d) = step.get("goto_rel").and_then(|v| v.as_array()) {
                let n: Vec<f64> = d.iter().filter_map(|x| x.as_f64()).collect();
                if n.len() == 3 {
                    let p = bot.position() + azalea::Vec3::new(n[0], n[1], n[2]);
                    eprintln!("macro: goto {p:?}");
                    bot.goto(azalea::pathfinder::goals::BlockPosGoal(azalea::BlockPos::new(
                        p.x as i32,
                        p.y as i32,
                        p.z as i32,
                    )));
                }
            } else if let Some(n) = step.get("repeat").and_then(|v| v.as_u64()) {
                if depth < 3 {
                    if let Some(inner) = step.get("steps") {
                        for _ in 0..n.min(100) {
                            macro_steps(bot, inner, depth + 1).await;
                        }
                    }
                }
            } else {
                eprintln!("macro: unknown step {step}");
            }
        }
    })
}

// ---- Trigger macros (F11b): Node-style {name, trigger, steps} from MACROS_FILE ----
static TMACROS: OnceLock<Vec<serde_json::Value>> = OnceLock::new();
static TMACRO_RUNNING: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();

pub(crate) fn tmacros() -> &'static Vec<serde_json::Value> {
    TMACROS.get_or_init(|| {
        let Ok(path) = std::env::var("MACROS_FILE") else {
            return vec![];
        };
        let parsed = std::fs::read_to_string(&path)
            .ok()
            .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok());
        match parsed {
            Some(v) => v
                .as_array()
                .map(|a| a.iter().take(10).cloned().collect())
                .unwrap_or_default(),
            None => {
                eprintln!("tmacro: cannot read or parse {path}");
                vec![]
            }
        }
    })
}

/// Fire every macro whose trigger type is `kind` (join, chat, death).
/// For chat, `chat_text` must contain the trigger's `match` (case-insensitive)
/// and must not be the bot's own message.
fn tmacro_trigger(bot: &Client, kind: &str, chat_text: Option<&str>) {
    for m in tmacros() {
        let Some(t) = m.get("trigger") else { continue };
        if t.get("type").and_then(|v| v.as_str()) != Some(kind) {
            continue;
        }
        if kind == "chat" {
            let (Some(text), Some(mt)) = (chat_text, t.get("match").and_then(|v| v.as_str())) else {
                continue;
            };
            let l = text.to_lowercase();
            if l.contains(&format!("<{}>", bot.profile.name.to_lowercase()))
                || !l.contains(&mt.to_lowercase())
            {
                continue;
            }
        }
        tmacro_spawn(bot.clone(), m.clone());
    }
}

/// Start the timer-trigger loops (called once per spawn).
fn tmacro_timers(bot: &Client) {
    for m in tmacros() {
        let Some(t) = m.get("trigger") else { continue };
        if t.get("type").and_then(|v| v.as_str()) != Some("timer") {
            continue;
        }
        let every = t.get("everySec").and_then(|v| v.as_f64()).unwrap_or(60.0).clamp(5.0, 86400.0);
        let (b, mm) = (bot.clone(), m.clone());
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(std::time::Duration::from_millis((every * 1000.0) as u64)).await;
                tmacro_spawn(b.clone(), mm.clone());
            }
        });
    }
}

pub(crate) fn tmacro_spawn(bot: Client, m: serde_json::Value) {
    let name = m.get("name").and_then(|v| v.as_str()).unwrap_or("macro").to_string();
    let key = format!("{}/{}", bot.profile.name, name);
    let fresh = TMACRO_RUNNING
        .get_or_init(|| Mutex::new(HashSet::new()))
        .lock()
        .unwrap()
        .insert(key.clone());
    if !fresh {
        return;
    }
    tokio::spawn(async move {
        let mut bot = bot;
        eprintln!("tmacro: {name} started");
        let mut vars: HashMap<String, String> = HashMap::new();
        if let Some(steps) = m.get("steps") {
            tmacro_steps(&mut bot, steps, &mut vars, 0).await;
        }
        eprintln!("tmacro: {name} finished");
        TMACRO_RUNNING.get().unwrap().lock().unwrap().remove(&key);
    });
}

static CHAT_TX: OnceLock<tokio::sync::broadcast::Sender<(String, String)>> = OnceLock::new();
/// Every received chat line as (bot name, text); waitChat subscribes to it.
fn chat_tx() -> &'static tokio::sync::broadcast::Sender<(String, String)> {
    CHAT_TX.get_or_init(|| tokio::sync::broadcast::channel(512).0)
}

/// CamelCase registry name -> minecraft item name ("OakLog" -> "oak_log").
pub(crate) fn item_snake(kind: &azalea::registry::Item) -> String {
    let d = format!("{:?}", kind);
    let mut o = String::new();
    for (i, ch) in d.chars().enumerate() {
        if ch.is_uppercase() && i > 0 {
            o.push('_');
        }
        o.extend(ch.to_lowercase());
    }
    o
}

/// The player's own main inventory + hotbar (menu slots 9..=44), like mineflayer items().
fn inv_slots(bot: &Client) -> Vec<azalea::inventory::ItemStack> {
    let inv = bot.component::<azalea::inventory::Inventory>();
    inv.inventory_menu
        .slots()
        .into_iter()
        .enumerate()
        .filter(|(i, _)| (9..=44).contains(i))
        .map(|(_, st)| st)
        .collect()
}

fn inv_items(bot: &Client) -> Vec<(String, i32)> {
    inv_slots(bot)
        .into_iter()
        .filter_map(|st| match st {
            azalea::inventory::ItemStack::Present(d) => Some((item_snake(&d.kind), d.count)),
            _ => None,
        })
        .collect()
}

/// Other players known on the tab list, as names.
fn other_players(bot: &Client) -> Vec<String> {
    let me = bot.profile.name.clone();
    let mut v: Vec<String> = bot
        .tab_list()
        .values()
        .map(|p| p.profile.name.clone())
        .filter(|n| !n.is_empty() && *n != me)
        .collect();
    v.sort();
    v.truncate(50);
    v
}

fn player_near(bot: &Client, dist: f64, name: Option<&str>) -> bool {
    let me = bot.position();
    let tab = bot.tab_list();
    let mut ecs = bot.ecs.lock();
    let mut q = ecs.query_filtered::<(&azalea::entity::EntityUuid, &Position), (
        With<azalea::entity::metadata::Player>,
        Without<LocalEntity>,
    )>();
    for (uuid, pos) in q.iter(&ecs) {
        if me.distance_to(pos) > dist {
            continue;
        }
        if let Some(want) = name {
            let got = tab.get(&**uuid).map(|p| p.profile.name.as_str()).unwrap_or("");
            if got != want {
                continue;
            }
        }
        return true;
    }
    false
}

/// Entity under the crosshair: nearest entity whose body centre is within `max`
/// blocks along the view ray and within ~0.9 blocks of the ray (approximate hitbox).
pub(crate) fn entity_at_cursor(bot: &Client, max: f64) -> Option<(MinecraftEntityId, f64, f64)> {
    let eye = bot.eye_position();
    let look = bot.component::<azalea::entity::LookDirection>();
    let yaw = (look.y_rot as f64).to_radians();
    let pitch = (look.x_rot as f64).to_radians();
    let (dx, dy, dz) = (-yaw.sin() * pitch.cos(), -pitch.sin(), yaw.cos() * pitch.cos());
    let inst = bot.component::<InstanceName>();
    let mut best: Option<(MinecraftEntityId, f64, f64)> = None;
    let mut ecs = bot.ecs.lock();
    let mut q = ecs.query_filtered::<(&MinecraftEntityId, &Position, &InstanceName), (
        Without<LocalEntity>,
        Without<Dead>,
        With<Health>,
    )>();
    for (&id, pos, i) in q.iter(&ecs) {
        if i != &inst {
            continue;
        }
        let (rx, ry, rz) = (pos.x - eye.x, pos.y + 0.9 - eye.y, pos.z - eye.z);
        let t = rx * dx + ry * dy + rz * dz;
        if t < 0.0 || t > max {
            continue;
        }
        let (px, py, pz) = (rx - dx * t, ry - dy * t, rz - dz * t);
        let perp = (px * px + py * py + pz * pz).sqrt();
        if perp <= 0.9 && best.map(|b| t < b.1).unwrap_or(true) {
            best = Some((id, t, perp));
        }
    }
    best
}

fn stack_custom_name(st: &azalea::inventory::ItemStack) -> Option<String> {
    let azalea::inventory::ItemStack::Present(item) = st else { return None };
    item.components
        .get::<azalea::inventory::components::CustomName>()
        .map(|c| c.name.to_string())
}

fn stack_lore_has(st: &azalea::inventory::ItemStack, text: &str) -> bool {
    let azalea::inventory::ItemStack::Present(item) = st else { return false };
    let want = text.to_lowercase();
    item.components
        .get::<azalea::inventory::components::Lore>()
        .map(|l| l.lines.iter().any(|x| x.to_string().to_lowercase().contains(&want)))
        .unwrap_or(false)
}

/// Slot of the first stack whose name (exact custom name first, then "contains"
/// custom name or item kind) and lore (optional) match.
fn find_slot(stacks: &[azalea::inventory::ItemStack], item: Option<&str>, lore: Option<&str>) -> Option<usize> {
    let lore_ok = |st: &azalea::inventory::ItemStack| lore.map(|l| stack_lore_has(st, l)).unwrap_or(true);
    let Some(name) = item else {
        return lore.and_then(|_| stacks.iter().position(|st| lore_ok(st) && matches!(st, azalea::inventory::ItemStack::Present(_))));
    };
    stacks
        .iter()
        .position(|st| lore_ok(st) && stack_custom_name(st).map(|n| n.eq_ignore_ascii_case(name)).unwrap_or(false))
        .or_else(|| stacks.iter().position(|st| lore_ok(st) && item_matches_name(st, name)))
}

/// Hotbar index (0..=8) of the first stack matching `name` (custom name or item kind).
fn hotbar_find(bot: &Client, name: &str) -> Option<u8> {
    let inv = bot.component::<azalea::inventory::Inventory>();
    let slots = inv.inventory_menu.slots();
    (36..=44usize).find(|&i| slots.get(i).map(|st| item_matches_name(st, name)).unwrap_or(false)).map(|i| (i - 36) as u8)
}

/// Select a hotbar item by name and right-click it (use item), like pressing the number key then right mouse.
pub(crate) async fn do_use_item(bot: &mut Client, item: Option<&str>) -> bool {
    use azalea::protocol::packets::game::s_interact::InteractionHand;
    if let Some(n) = item {
        match hotbar_find(bot, n) {
            Some(slot) => {
                let entity = bot.entity;
                bot.ecs.lock().send_event(azalea::inventory::SetSelectedHotbarSlotEvent { entity, slot });
                eprintln!("tmacro: select hotbar slot {slot} for \"{n}\"");
                tokio::time::sleep(std::time::Duration::from_millis(400)).await;
            }
            None => {
                eprintln!("tmacro: select: \"{n}\" not in hotbar");
                return false;
            }
        }
    }
    let look = bot.component::<azalea::entity::LookDirection>();
    let _ = bot.write_packet(azalea::protocol::packets::game::s_use_item::ServerboundUseItem {
        hand: InteractionHand::MainHand,
        sequence: 1,
        yaw: look.y_rot,
        pitch: look.x_rot,
    });
    eprintln!("tmacro: useItem {}", item.unwrap_or("(held)"));
    true
}

/// Wait for a server window, then click the slot matching item name / lore (or a fixed slot).
async fn do_gui_click(bot: &mut Client, item: Option<String>, lore: Option<String>, slot: Option<u16>, timeout_s: f64) -> Option<u16> {
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs_f64(timeout_s.clamp(0.5, 120.0));
    let mut opened = false;
    loop {
        if let Some(h) = bot.get_open_container() {
            opened = true;
            let contents = h.contents().unwrap_or_default();
            let sl = if slot.is_some() {
                slot
            } else if !contents.is_empty() {
                find_slot(&contents, item.as_deref(), lore.as_deref()).map(|i| i as u16)
            } else {
                None
            };
            if let Some(sl) = sl {
                tokio::time::sleep(std::time::Duration::from_millis(300)).await;
                h.click(azalea::inventory::operations::PickupClick::Left { slot: Some(sl) });
                eprintln!("tmacro: guiClick slot {sl} (item {:?} lore {:?})", item, lore);
                return Some(sl);
            }
        }
        if std::time::Instant::now() >= deadline {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(250)).await;
    }
    eprintln!("tmacro: guiClick not found (window opened: {opened}) item {:?} lore {:?}", item, lore);
    None
}

/// Nearest living entity (has a Health component) within `max` blocks, other than ourselves.
pub(crate) fn nearest_living(bot: &Client, max: f64) -> Option<(MinecraftEntityId, azalea::Vec3)> {
    let me = bot.position();
    let inst = bot.component::<InstanceName>();
    let mut best: Option<(MinecraftEntityId, azalea::Vec3, f64)> = None;
    let mut ecs = bot.ecs.lock();
    let mut q = ecs.query_filtered::<(&MinecraftEntityId, &Position, &InstanceName), (
        Without<LocalEntity>,
        Without<Dead>,
        With<Health>,
    )>();
    for (&id, pos, i) in q.iter(&ecs) {
        if i != &inst {
            continue;
        }
        let d = me.distance_to(pos);
        if d <= max && best.as_ref().map(|b| d < b.2).unwrap_or(true) {
            best = Some((id, azalea::Vec3::new(pos.x, pos.y, pos.z), d));
        }
    }
    best.map(|b| (b.0, b.1))
}

fn tmacro_tpl(t: &str, vars: &HashMap<String, String>) -> String {
    let mut o = t.to_string();
    for (k, v) in vars {
        o = o.replace(&format!("{{{{{k}}}}}"), v);
    }
    o
}

fn tmacro_cond(bot: &Client, c: Option<&serde_json::Value>, vars: &HashMap<String, String>) -> bool {
    let Some(c) = c else { return false };
    let ty = c.get("type").and_then(|v| v.as_str()).unwrap_or("");
    let n = c.get("n").and_then(|v| v.as_f64()).unwrap_or(0.0);
    let var = c.get("var").and_then(|v| v.as_str()).unwrap_or("");
    let r = match ty {
        "health_below" => (bot.health() as f64) < n,
        "food_below" => (bot.hunger().food as f64) < n,
        "var_equals" => {
            vars.get(var).map(|v| v.as_str()).unwrap_or("")
                == c.get("value").and_then(|v| v.as_str()).unwrap_or("")
        }
        "var_set" => vars.get(var).map(|v| !v.is_empty()).unwrap_or(false),
        "has_item" => {
            let want = c.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let min = c.get("min").and_then(|v| v.as_f64()).unwrap_or(1.0);
            let total: i32 = inv_items(bot).iter().filter(|(nm, _)| nm.as_str() == want).map(|(_, cnt)| *cnt).sum();
            total as f64 >= min
        }
        "inventory_full" => inv_slots(bot)
            .iter()
            .all(|st| matches!(st, azalea::inventory::ItemStack::Present(_))),
        "player_near" => {
            let d = c.get("dist").and_then(|v| v.as_f64()).unwrap_or(16.0);
            player_near(bot, d, c.get("name").and_then(|v| v.as_str()))
        }
        _ => false,
    };
    if c.get("not").and_then(|v| v.as_bool()).unwrap_or(false) {
        !r
    } else {
        r
    }
}

fn tmacro_steps<'a>(
    bot: &'a mut Client,
    steps: &'a serde_json::Value,
    vars: &'a mut HashMap<String, String>,
    depth: u32,
) -> std::pin::Pin<Box<dyn std::future::Future<Output = ()> + Send + 'a>> {
    Box::pin(async move {
        let Some(list) = steps.as_array() else { return };
        for s in list {
            let ty = s.get("type").and_then(|v| v.as_str()).unwrap_or("");
            match ty {
                "chat" => {
                    if let Some(t) = s.get("text").and_then(|v| v.as_str()) {
                        let t = tmacro_tpl(t, vars);
                        bot.chat(&t);
                        eprintln!("tmacro: chat {t}");
                    }
                }
                "wait" => {
                    let sec = s.get("sec").and_then(|v| v.as_f64()).unwrap_or(0.0).clamp(0.0, 3600.0);
                    tokio::time::sleep(std::time::Duration::from_millis((sec * 1000.0) as u64)).await;
                }
                "set" => {
                    let k = s.get("var").and_then(|v| v.as_str()).unwrap_or("").to_string();
                    let v = tmacro_tpl(s.get("value").and_then(|v| v.as_str()).unwrap_or(""), vars);
                    if !k.is_empty() {
                        vars.insert(k, v);
                    }
                }
                "if" => {
                    let branch = if tmacro_cond(bot, s.get("cond"), vars) { "then" } else { "else" };
                    eprintln!("tmacro: if -> {branch}");
                    if depth < 3 {
                        if let Some(b) = s.get(branch) {
                            tmacro_steps(bot, b, vars, depth + 1).await;
                        }
                    }
                }
                "repeat" => {
                    let times = s.get("times").and_then(|v| v.as_u64()).unwrap_or(1).min(100);
                    if depth < 3 {
                        if let Some(inner) = s.get("steps") {
                            for _ in 0..times {
                                tmacro_steps(bot, inner, vars, depth + 1).await;
                            }
                        }
                    }
                }
                "jump" => {
                    bot.jump();
                }
                "waitChat" => {
                    let want = tmacro_tpl(s.get("match").and_then(|v| v.as_str()).unwrap_or(""), vars).to_lowercase();
                    let sec = s.get("timeoutSec").and_then(|v| v.as_f64()).unwrap_or(60.0).clamp(1.0, 3600.0);
                    let me = bot.profile.name.clone();
                    let mut rx = chat_tx().subscribe();
                    let got = tokio::time::timeout(std::time::Duration::from_millis((sec * 1000.0) as u64), async {
                        loop {
                            match rx.recv().await {
                                Ok((n, t)) => {
                                    if n == me && t.to_lowercase().contains(&want) {
                                        return true;
                                    }
                                }
                                Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                                Err(_) => return false,
                            }
                        }
                    })
                    .await
                    .unwrap_or(false);
                    eprintln!("tmacro: waitChat {}", if got { "matched" } else { "timed out" });
                }
                "look" => {
                    let g = |k: &str| s.get(k).and_then(|v| v.as_f64()).unwrap_or(0.0);
                    bot.look_at(azalea::Vec3::new(g("x"), g("y"), g("z")));
                    eprintln!("tmacro: look");
                    tokio::time::sleep(std::time::Duration::from_millis(300)).await;
                }
                "goto" => {
                    let g = |k: &str| s.get(k).and_then(|v| v.as_f64()).unwrap_or(0.0);
                    let target = azalea::Vec3::new(g("x"), g("y"), g("z"));
                    eprintln!("tmacro: goto {target:?}");
                    bot.goto(azalea::pathfinder::goals::RadiusGoal { pos: target, radius: 1.5 });
                    let mut last = bot.position();
                    let mut still = 0;
                    for i in 0..240 {
                        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
                        let p = bot.position();
                        if p.distance_to(&target) <= 2.0 {
                            break;
                        }
                        if p.distance_to(&last) < 0.02 {
                            still += 1;
                        } else {
                            still = 0;
                        }
                        if i >= 4 && still >= 6 {
                            break;
                        }
                        last = p;
                    }
                    eprintln!("tmacro: goto done at {:?}", bot.position());
                }
                "sneak" => {
                    use azalea::protocol::packets::game::s_player_input::ServerboundPlayerInput;
                    let on = s.get("on").and_then(|v| v.as_bool()).unwrap_or(false);
                    let r = bot.write_packet(ServerboundPlayerInput {
                        forward: false,
                        backward: false,
                        left: false,
                        right: false,
                        jump: false,
                        shift: on,
                        sprint: false,
                    });
                    eprintln!("tmacro: sneak {on} (packet write ok: {})", r.is_ok());
                    static SNEAKING: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
                    let set = SNEAKING.get_or_init(|| Mutex::new(HashSet::new()));
                    if on {
                        // hold the key: resend the shift state every 100 ms until sneak off
                        let fresh = set.lock().unwrap().insert(bot.profile.name.clone());
                        if fresh {
                            let b = bot.clone();
                            tokio::spawn(async move {
                                use azalea::protocol::packets::game::s_player_input::ServerboundPlayerInput;
                                while SNEAKING.get().unwrap().lock().unwrap().contains(&b.profile.name) {
                                    tokio::time::sleep(std::time::Duration::from_millis(100)).await;
                                    let _ = b.write_packet(ServerboundPlayerInput {
                                        forward: false,
                                        backward: false,
                                        left: false,
                                        right: false,
                                        jump: false,
                                        shift: true,
                                        sprint: false,
                                    });
                                }
                            });
                        }
                    } else {
                        set.lock().unwrap().remove(&bot.profile.name);
                    }
                }
                "click" => {
                    use azalea::protocol::packets::game::s_interact::InteractionHand;
                    let right = s.get("button").and_then(|v| v.as_str()) == Some("right");
                    if right {
                        let look = bot.component::<azalea::entity::LookDirection>();
                        let _ = bot.write_packet(azalea::protocol::packets::game::s_use_item::ServerboundUseItem {
                            hand: InteractionHand::MainHand,
                            sequence: 1,
                            yaw: look.y_rot,
                            pitch: look.x_rot,
                        });
                        eprintln!("tmacro: click right (use item)");
                    } else {
                        let aim = s.get("aim").and_then(|v| v.as_bool()).unwrap_or(true);
                        // Debug: dump what the client currently sees nearby, so a CI
                        // failure shows exactly which entity was (not) targeted.
                        {
                            let eye = bot.eye_position();
                            let look = bot.component::<azalea::entity::LookDirection>();
                            eprintln!("tmacro: click-left eye=({:.2},{:.2},{:.2}) yaw={:.1} pitch={:.1}", eye.x, eye.y, eye.z, look.y_rot, look.x_rot);
                            let inst = bot.component::<InstanceName>();
                            let me = bot.position();
                            let mut ecs = bot.ecs.lock();
                            let mut q = ecs.query_filtered::<(&MinecraftEntityId, &Position, &azalea::entity::EntityKind, &InstanceName, Option<&Health>), (
                                Without<LocalEntity>,
                                Without<Dead>,
                            )>();
                            for (&id, pos, kind, i, hp) in q.iter(&ecs) {
                                if i != &inst { continue; }
                                let d = me.distance_to(pos);
                                if d <= 6.0 {
                                    eprintln!("tmacro: click-left candidate id={id:?} kind={:?} pos=({:.2},{:.2},{:.2}) d={d:.2} hp={:?}", kind.0, pos.x, pos.y, pos.z, hp.map(|h| h.0));
                                }
                            }
                        }
                        let mut target = entity_at_cursor(bot, 3.5);
                        let mut aimed = false;
                        if target.is_none() && aim {
                            if let Some((id, p)) = nearest_living(bot, 4.5) {
                                bot.look_at(azalea::Vec3::new(p.x, p.y + 0.9, p.z));
                                tokio::time::sleep(std::time::Duration::from_millis(250)).await;
                                target = Some((id, 0.0, 0.0));
                                aimed = true;
                            }
                        }
                        if let Some((id, t, perp)) = target {
                            bot.attack(id);
                            if aimed {
                                eprintln!("tmacro: click left (auto-aim, attack {id:?} nearest living entity)");
                            } else {
                                eprintln!("tmacro: click left (attack {id:?} along view ray, t={t:.2} off-axis={perp:.2})");
                            }
                        } else {
                            let _ = bot.write_packet(azalea::protocol::packets::game::s_swing::ServerboundSwing {
                                hand: InteractionHand::MainHand,
                            });
                            eprintln!("tmacro: click left (swing, nothing under the crosshair)");
                        }
                    }
                }
                "select" => {
                    let by_name = s.get("item").and_then(|v| v.as_str()).map(|t| tmacro_tpl(t, vars));
                    let slot = match (by_name.as_deref(), s.get("slot").and_then(|v| v.as_u64())) {
                        (Some(n), _) => hotbar_find(bot, n),
                        (None, Some(sl)) if sl < 9 => Some(sl as u8),
                        _ => None,
                    };
                    match slot {
                        Some(slot) => {
                            let entity = bot.entity;
                            bot.ecs.lock().send_event(azalea::inventory::SetSelectedHotbarSlotEvent { entity, slot });
                            eprintln!("tmacro: select hotbar slot {slot} ({:?})", by_name);
                            tokio::time::sleep(std::time::Duration::from_millis(400)).await;
                        }
                        None => eprintln!("tmacro: select: nothing matches {:?}", by_name),
                    }
                }
                "useItem" => {
                    let by_name = s.get("item").and_then(|v| v.as_str()).map(|t| tmacro_tpl(t, vars));
                    do_use_item(bot, by_name.as_deref()).await;
                }
                "waitWindow" => {
                    let secs = s.get("timeoutSec").and_then(|v| v.as_f64()).unwrap_or(10.0).clamp(0.5, 300.0);
                    let mut got = false;
                    for _ in 0..((secs * 4.0) as u32).max(1) {
                        if bot.get_open_container().is_some() {
                            got = true;
                            break;
                        }
                        tokio::time::sleep(std::time::Duration::from_millis(250)).await;
                    }
                    eprintln!("tmacro: waitWindow {}", if got { "opened" } else { "timed out" });
                }
                "guiClick" => {
                    let item = s.get("item").and_then(|v| v.as_str()).map(|t| tmacro_tpl(t, vars));
                    let lore = s.get("lore").and_then(|v| v.as_str()).map(|t| tmacro_tpl(t, vars));
                    let slot = s.get("slot").and_then(|v| v.as_u64()).map(|v| v as u16);
                    let secs = s.get("timeoutSec").and_then(|v| v.as_f64()).unwrap_or(10.0);
                    do_gui_click(bot, item, lore, slot, secs).await;
                }
                "openMenuAndClick" => {
                    let item = s.get("item").and_then(|v| v.as_str()).map(|t| tmacro_tpl(t, vars));
                    let option = s.get("option").and_then(|v| v.as_str()).map(|t| tmacro_tpl(t, vars));
                    let lore = s.get("lore").and_then(|v| v.as_str()).map(|t| tmacro_tpl(t, vars));
                    let secs = s.get("timeoutSec").and_then(|v| v.as_f64()).unwrap_or(10.0);
                    if do_use_item(bot, item.as_deref()).await {
                        let r = do_gui_click(bot, option.clone(), lore, None, secs).await;
                        eprintln!("tmacro: openMenuAndClick {}", if r.is_some() { "done" } else { "failed" });
                    } else {
                        eprintln!("tmacro: openMenuAndClick failed (item not in hotbar)");
                    }
                }
                "gui" => {
                    let slot = s.get("slot").and_then(|v| v.as_u64()).unwrap_or(0) as u16;
                    match bot.get_open_container() {
                        Some(h) => {
                            h.click(azalea::inventory::operations::PickupClick::Left { slot: Some(slot) });
                            eprintln!("tmacro: gui clicked slot {slot}");
                        }
                        None => eprintln!("tmacro: gui: no window open"),
                    }
                }
                "forEachPlayer" => {
                    if depth < 3 {
                        if let Some(inner) = s.get("steps") {
                            for n in other_players(bot) {
                                vars.insert("player".to_string(), n);
                                tmacro_steps(bot, inner, vars, depth + 1).await;
                            }
                        }
                    }
                }
                "forEachItem" => {
                    if depth < 3 {
                        if let Some(inner) = s.get("steps") {
                            let mut items = inv_items(bot);
                            items.truncate(50);
                            for (n, cnt) in items {
                                vars.insert("item".to_string(), n);
                                vars.insert("count".to_string(), cnt.to_string());
                                tmacro_steps(bot, inner, vars, depth + 1).await;
                            }
                        }
                    }
                }
                "logout" => {
                    eprintln!("tmacro: logout");
                    mark_stopped(&bot.profile.name);
                    bot.disconnect();
                    return;
                }
                "reconnect" => {
                    eprintln!("tmacro: reconnect");
                    bot.disconnect();
                    return;
                }
                "runMacro" => {
                    let want = s.get("name").and_then(|v| v.as_str()).unwrap_or("");
                    let found = tmacros()
                        .iter()
                        .find(|m| m.get("name").and_then(|v| v.as_str()) == Some(want));
                    match found {
                        Some(m) if depth < 3 => {
                            if let Some(inner) = m.get("steps") {
                                tmacro_steps(bot, inner, vars, depth + 1).await;
                            }
                        }
                        _ => eprintln!("tmacro: runMacro: no macro {want:?} or nested too deep"),
                    }
                }
                _ => eprintln!("tmacro: unknown step {s}"),
            }
        }
    })
}

/// Villager trading (F6): interact with the nearest villager (ServerboundInteract,
/// there is no Client::entity_interact in 0.11.0), wait for the merchant menu,
/// select trade `idx` (ServerboundSelectTrade makes the server fill the payment
/// slots from our inventory) and shift-click the result slot (menu slot 2).
async fn villager_trade(bot: &mut Client, idx: u32) {
    use azalea::entity::metadata::Villager;
    use azalea::protocol::packets::game::s_interact::{ActionType, InteractionHand, ServerboundInteract};
    use azalea::protocol::packets::game::s_select_trade::ServerboundSelectTrade;
    let mut target: Option<MinecraftEntityId> = None;
    let mut best = f64::INFINITY;
    {
        let me = bot.position();
        let mut ecs = bot.ecs.lock();
        let mut q = ecs.query_filtered::<(&MinecraftEntityId, &Position), With<Villager>>();
        for (&id, pos) in q.iter(&ecs) {
            let d = me.distance_to(pos);
            if d < 5.0 && d < best {
                best = d;
                target = Some(id);
            }
        }
    }
    let Some(id) = target else {
        eprintln!("trade: no villager within 5 blocks");
        return;
    };
    let _ = bot.write_packet(ServerboundInteract {
        entity_id: *id,
        action: ActionType::Interact { hand: InteractionHand::MainHand },
        using_secondary_action: false,
    });
    let mut menu = None;
    for _ in 0..20 {
        tokio::time::sleep(std::time::Duration::from_millis(250)).await;
        if let Some(h) = bot.get_open_container() {
            menu = Some(h);
            break;
        }
    }
    let Some(h) = menu else {
        eprintln!("trade: merchant menu did not open");
        return;
    };
    eprintln!("trade: merchant menu open, selecting trade {idx}");
    tokio::time::sleep(std::time::Duration::from_millis(500)).await;
    let _ = bot.write_packet(ServerboundSelectTrade { item: idx });
    tokio::time::sleep(std::time::Duration::from_millis(800)).await;
    h.click(azalea::inventory::operations::QuickMoveClick::Left { slot: 2 });
    eprintln!("trade: result shift-clicked");
    tokio::time::sleep(std::time::Duration::from_millis(1000)).await;
}

/// Inventory actions (F6): equip hotbar slot, drop a stack, take everything
/// out of the nearest chest. All verified against azalea 0.11.0 sources:
/// SetSelectedHotbarSlotEvent (azalea-client inventory.rs), ThrowClick and
/// QuickMoveClick (azalea-inventory operations.rs), steal.rs chest pattern.
async fn inv_actions(mut bot: Client) {
    let delay: u64 = std::env::var("INV_DELAY").ok().and_then(|v| v.parse().ok()).unwrap_or(12);
    tokio::time::sleep(std::time::Duration::from_secs(delay)).await;
    if let Ok(slot) = std::env::var("INV_EQUIP") {
        if let Ok(slot) = slot.parse::<u8>() {
            let entity = bot.entity;
            bot.ecs
                .lock()
                .send_event(azalea::inventory::SetSelectedHotbarSlotEvent { entity, slot });
            eprintln!("inv: equip hotbar slot {slot}");
        }
    }
    tokio::time::sleep(std::time::Duration::from_secs(1)).await;
    if std::env::var("INV_CRAFT").is_ok() {
        // player inventory menu: 0 = craft output, 1..=4 = 2x2 grid, 36 = hotbar 0
        match bot.open_inventory() {
            Some(inv) => {
                use azalea::inventory::operations::{PickupClick, QuickMoveClick};
                inv.click(PickupClick::Left { slot: Some(36) });
                tokio::time::sleep(std::time::Duration::from_millis(400)).await;
                inv.click(PickupClick::Left { slot: Some(1) });
                tokio::time::sleep(std::time::Duration::from_millis(800)).await;
                inv.click(QuickMoveClick::Left { slot: 0 });
                eprintln!("inv: craft clicks sent");
                tokio::time::sleep(std::time::Duration::from_millis(800)).await;
            }
            None => eprintln!("inv: craft - could not open inventory"),
        }
    }
    if let Ok(idx) = std::env::var("VILLAGER_TRADE") {
        if let Ok(idx) = idx.parse::<u32>() {
            villager_trade(&mut bot, idx).await;
        }
    }
    if let Ok(slot) = std::env::var("INV_DROP_SLOT") {
        if let Ok(slot) = slot.parse::<u16>() {
            match bot.open_inventory() {
                Some(inv) => {
                    inv.click(azalea::inventory::operations::ThrowClick::All { slot });
                    eprintln!("inv: threw stack in slot {slot}");
                    tokio::time::sleep(std::time::Duration::from_millis(500)).await;
                }
                None => eprintln!("inv: could not open inventory"),
            }
        }
    }
    if std::env::var("CHEST_TAKE").is_ok() {
        // the chunk update for a just-placed chest can lag: retry a few times
        let mut found = None;
        for attempt in 0..6 {
            found = bot
                .world()
                .read()
                .find_block(bot.position(), &azalea::registry::Block::Chest.into());
            if found.is_some() {
                break;
            }
            eprintln!("chest: none found yet (attempt {attempt})");
            tokio::time::sleep(std::time::Duration::from_secs(2)).await;
        }
        let Some(pos) = found else {
            eprintln!("chest: none found");
            return;
        };
        let me = bot.position();
        let d = ((pos.x as f64 - me.x).powi(2) + (pos.y as f64 - me.y).powi(2) + (pos.z as f64 - me.z).powi(2)).sqrt();
        if d > 5.0 {
            eprintln!("chest: nearest chest {d:.1} blocks away, skipping");
            return;
        }
        let mut opened = None;
        for attempt in 0..3 {
            opened = bot.open_container_at(pos).await;
            if opened.is_some() {
                break;
            }
            eprintln!("chest: could not open (attempt {attempt})");
            tokio::time::sleep(std::time::Duration::from_secs(1)).await;
        }
        let Some(chest) = opened else {
            eprintln!("chest: could not open");
            return;
        };
        let items = chest.contents().unwrap_or_default();
        let mut taken = 0;
        for (i, stack) in items.iter().enumerate() {
            if let azalea::inventory::ItemStack::Present(_) = stack {
                chest.click(azalea::inventory::operations::QuickMoveClick::Left { slot: i as u16 });
                taken += 1;
                tokio::time::sleep(std::time::Duration::from_millis(200)).await;
            }
        }
        eprintln!("chest: took {taken} stacks");
        tokio::time::sleep(std::time::Duration::from_secs(1)).await;
    }
}

/// Autoclicker (F9): attack the nearest live monster within 4 blocks.
/// Same query pattern as azalea's own killaura example (0.11.0).
pub(crate) static CTRL_BOTS: OnceLock<Mutex<HashMap<String, Client>>> = OnceLock::new();

/// Build label baked in by CI (AFK_BUILD = workflow run number), shown in the
/// app's top bar so a screenshot proves which build is running.
pub fn build_version() -> &'static str {
    option_env!("AFK_BUILD").unwrap_or("dev")
}

/// Play-state packet counter per bot (cfg name), for the stuck-connect
/// diagnostics: after "config: finished" it tells whether ANY bytes arrive.
pub(crate) static PLAY_PKTS: OnceLock<Mutex<HashMap<String, u64>>> = OnceLock::new();

pub(crate) fn play_packets(name: &str) -> u64 {
    PLAY_PKTS
        .get_or_init(|| Mutex::new(HashMap::new()))
        .lock()
        .unwrap()
        .get(name)
        .copied()
        .unwrap_or(0)
}
static CTRL_STARTED: OnceLock<()> = OnceLock::new();
static WIN_TITLE: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();

pub(crate) fn stack_json(i: usize, st: &azalea::inventory::ItemStack) -> Option<serde_json::Value> {
    let azalea::inventory::ItemStack::Present(d) = st else { return None };
    let item = item_snake(&d.kind);
    let name = stack_custom_name(st).unwrap_or_else(|| item.clone());
    let lore: Vec<String> = d
        .components
        .get::<azalea::inventory::components::Lore>()
        .map(|l| l.lines.iter().map(|x| x.to_string()).collect())
        .unwrap_or_default();
    Some(serde_json::json!({"i": i, "name": name, "item": item, "count": d.count, "lore": lore}))
}

/// Window (or the player inventory when none is open) as JSON for the app.
fn ctrl_snapshot(bot: &Client) -> serde_json::Value {
    // azalea panics when inventory/health components are read while the
    // client sits in an anti-bot limbo (they only exist in a real world).
    // A limbo bot must keep its state push alive, so fall back to a minimal
    // snapshot instead of letting the task die.
    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| ctrl_snapshot_inner(bot))) {
        Ok(v) => v,
        Err(_) => serde_json::json!({"bot": bot.profile.name, "window": 0, "title": "Inventory", "limbo": true}),
    }
}

fn ctrl_snapshot_inner(bot: &Client) -> serde_json::Value {
    let (wid, menu, clen) = match bot.get_open_container() {
        Some(h) => (h.id(), h.menu(), h.contents().map(|c| c.len()).unwrap_or(0)),
        None => (0, Some(bot.component::<azalea::inventory::Inventory>().inventory_menu.clone()), 0),
    };
    let title = if wid == 0 {
        "Inventory".to_string()
    } else {
        WIN_TITLE
            .get_or_init(|| Mutex::new(HashMap::new()))
            .lock()
            .unwrap()
            .get(&bot.profile.name)
            .cloned()
            .unwrap_or_default()
    };
    let slots_all = menu.map(|m| m.slots()).unwrap_or_default();
    let slots: Vec<serde_json::Value> = slots_all.iter().enumerate().filter_map(|(i, st)| stack_json(i, st)).collect();
    let pos = bot.position();
    serde_json::json!({"bot": bot.profile.name, "window": wid, "title": title, "container_slots": clen,
        "total": slots_all.len(), "slots": slots,
        "health": bot.health(), "food": bot.hunger().food,
        "x": (pos.x * 10.0).round() / 10.0, "y": (pos.y * 10.0).round() / 10.0, "z": (pos.z * 10.0).round() / 10.0})
}

fn ctrl_emit(bot: &Client) {
    println!("@@STATE {}", ctrl_snapshot(bot));
}

async fn ctrl_state_loop(bot: Client) {
    let mut last = String::new();
    loop {
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
        let s = ctrl_snapshot(&bot).to_string();
        if s != last {
            println!("@@STATE {s}");
            last = s;
        }
    }
}

fn ctrl_register(bot: &Client) {
    CTRL_BOTS
        .get_or_init(|| Mutex::new(HashMap::new()))
        .lock()
        .unwrap()
        .insert(bot.profile.name.clone(), bot.clone());
    CTRL_STARTED.get_or_init(|| {
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<String>();
        std::thread::spawn(move || {
            use std::io::BufRead;
            for line in std::io::stdin().lock().lines().map_while(Result::ok) {
                let _ = tx.send(line);
            }
        });
        tokio::spawn(async move {
            while let Some(line) = rx.recv().await {
                ctrl_cmd(&line).await;
            }
        });
    });
}

async fn ctrl_cmd(line: &str) {
    use azalea::inventory::operations::{ClickOperation, PickupClick, QuickMoveClick, SwapClick, ThrowClick};
    let Ok(v) = serde_json::from_str::<serde_json::Value>(line.trim()) else { return };
    let bot = {
        let reg = CTRL_BOTS.get_or_init(|| Mutex::new(HashMap::new())).lock().unwrap();
        match v.get("bot").and_then(|b| b.as_str()) {
            Some(n) => reg.get(n).cloned(),
            None => reg.values().next().cloned(),
        }
    };
    let Some(mut bot) = bot else { return };
    let cmd = v.get("cmd").and_then(|c| c.as_str()).unwrap_or("");
    match cmd {
        "state" => ctrl_emit(&bot),
        "click" => {
            let slot = v.get("slot").and_then(|s| s.as_u64()).unwrap_or(0) as u16;
            let hotbar = v.get("hotbar").and_then(|s| s.as_u64()).unwrap_or(0) as u8;
            let button = v.get("button").and_then(|s| s.as_str()).unwrap_or("left");
            let op: ClickOperation = match button {
                "left" => PickupClick::Left { slot: Some(slot) }.into(),
                "right" => PickupClick::Right { slot: Some(slot) }.into(),
                "shift" => QuickMoveClick::Left { slot }.into(),
                "shift_right" => QuickMoveClick::Right { slot }.into(),
                "drop" => ThrowClick::Single { slot }.into(),
                "drop_all" => ThrowClick::All { slot }.into(),
                "swap" => SwapClick { source_slot: slot, target_slot: hotbar }.into(),
                _ => return,
            };
            if let Some(h) = bot.get_open_container() {
                h.click(op);
            } else if let Some(i) = bot.open_inventory() {
                i.click(op);
            }
            eprintln!("ctrl: click {button} slot {slot}");
            tokio::time::sleep(std::time::Duration::from_millis(500)).await;
            ctrl_emit(&bot);
        }
        "close" => {
            if let Some(h) = bot.get_open_container() {
                h.close();
            }
            eprintln!("ctrl: close window");
            tokio::time::sleep(std::time::Duration::from_millis(500)).await;
            ctrl_emit(&bot);
        }
        "chat" => {
            let text = v.get("text").and_then(|s| s.as_str()).unwrap_or("");
            if !text.is_empty() {
                bot.chat(text);
                eprintln!("ctrl: chat {text}");
            }
        }
        "select" => {
            let slot = v.get("slot").and_then(|s| s.as_u64()).unwrap_or(0).min(8) as u8;
            let entity = bot.entity;
            bot.ecs.lock().send_event(azalea::inventory::SetSelectedHotbarSlotEvent { entity, slot });
            eprintln!("ctrl: select hotbar {slot}");
        }
        "use" => {
            let item = v.get("item").and_then(|s| s.as_str()).map(|s| s.to_string());
            do_use_item(&mut bot, item.as_deref()).await;
        }
        _ => {}
    }
}

const FOODS: &[&str] = &[
    "golden_carrot", "cooked_beef", "cooked_porkchop", "cooked_mutton", "cooked_salmon", "cooked_chicken",
    "cooked_cod", "bread", "baked_potato", "pumpkin_pie", "carrot", "apple", "melon_slice", "cookie",
    "beetroot", "sweet_berries", "dried_kelp", "beef", "porkchop", "mutton", "chicken", "cod", "salmon", "potato",
];

/// Best food in the hotbar (menu slots 36..=44): (hotbar index, item name).
fn pick_food(bot: &Client) -> Option<(u8, String)> {
    let inv = bot.component::<azalea::inventory::Inventory>();
    let slots = inv.inventory_menu.slots();
    for name in FOODS {
        for i in 36..=44usize {
            if let Some(azalea::inventory::ItemStack::Present(d)) = slots.get(i) {
                if item_snake(&d.kind) == *name {
                    return Some(((i - 36) as u8, name.to_string()));
                }
            }
        }
    }
    None
}

/// Auto-eat (Node parity): when food is low, select a hotbar food item and use it.
async fn autoeat_loop(bot: Client) {
    use azalea::protocol::packets::game::s_interact::InteractionHand;
    let below: u32 = std::env::var("AUTOEAT_BELOW").ok().and_then(|v| v.parse().ok()).unwrap_or(14);
    loop {
        tokio::time::sleep(std::time::Duration::from_secs(2)).await;
        if is_stopped(&bot.profile.name) || sched_is_off(&bot.profile.name) {
            return;
        }
        if !webui::toggle_get(&bot.profile.name, "autoEatEnabled") {
            continue;
        }
        let food = bot.hunger().food as u32;
        if food >= below {
            continue;
        }
        let Some((slot, name)) = pick_food(&bot) else { continue };
        let entity = bot.entity;
        bot.ecs.lock().send_event(azalea::inventory::SetSelectedHotbarSlotEvent { entity, slot });
        tokio::time::sleep(std::time::Duration::from_millis(400)).await;
        let look = bot.component::<azalea::entity::LookDirection>();
        let _ = bot.write_packet(azalea::protocol::packets::game::s_use_item::ServerboundUseItem {
            hand: InteractionHand::MainHand,
            sequence: 1,
            yaw: look.y_rot,
            pitch: look.x_rot,
        });
        eprintln!("autoeat: eating {name} from hotbar {slot} (food {food})");
        tokio::time::sleep(std::time::Duration::from_millis(2200)).await;
        let inv = bot.component::<azalea::inventory::Inventory>();
        let left: i64 = inv.inventory_menu.slots()[36..=44]
            .iter()
            .map(|st| match st {
                azalea::inventory::ItemStack::Present(d) if item_snake(&d.kind) == name => d.count as i64,
                _ => 0,
            })
            .sum();
        eprintln!("autoeat: {name} left={left}");
    }
}

async fn autoclick_loop(mut bot: Client, cps: u64) {
    let delay = std::time::Duration::from_millis(1000 / cps.clamp(1, 20));
    loop {
        tokio::time::sleep(delay).await;
        if is_stopped(&bot.profile.name) || sched_is_off(&bot.profile.name) {
            return;
        }
        if bot.has_attack_cooldown() {
            eprintln!("autoclick: attack cooldown active, skipping");
            continue;
        }
        let mut nearest: Option<MinecraftEntityId> = None;
        let mut nearest_distance = f64::INFINITY;
        let bot_position = bot.eye_position();
        let bot_instance_name = bot.component::<InstanceName>();
        let mut seen_any = 0usize;
        {
            let mut ecs = bot.ecs.lock();
            let mut query = ecs
                .query_filtered::<(&MinecraftEntityId, &Position, &InstanceName), (
                    With<AbstractMonster>,
                    Without<LocalEntity>,
                    Without<Dead>,
                )>();
            for (&entity_id, position, instance_name) in query.iter(&ecs) {
                seen_any += 1;
                if instance_name != &bot_instance_name {
                    continue;
                }
                let distance = bot_position.distance_to(position);
                if distance < 4. && distance < nearest_distance {
                    nearest = Some(entity_id);
                    nearest_distance = distance;
                }
            }
        }
        if let Some(target) = nearest {
            eprintln!("autoclick: attacking {target:?} at {nearest_distance:.2} blocks");
            bot.attack(target);
        } else {
            eprintln!("autoclick: no monster in range (seen {seen_any} monsters total, eye {bot_position:?})");
        }
    }
}

/// Append one line to the bot's chat history file (F8, 5000 lines max).
fn chat_history_log(bot_name: &str, line: &str) {
    let Ok(dir) = std::env::var("CHAT_LOG_DIR") else { return };
    let path = format!("{dir}/{bot_name}.log");
    let entry = format!(
        "{} {line}\n",
        Local::now().format("%Y-%m-%d %H:%M:%S")
    );
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&path) {
        use std::io::Write;
        let _ = f.write_all(entry.as_bytes());
    }
    static COUNT: OnceLock<Mutex<HashMap<String, u64>>> = OnceLock::new();
    let counts = COUNT.get_or_init(|| Mutex::new(HashMap::new()));
    let mut counts = counts.lock().unwrap();
    let n = counts.entry(bot_name.to_string()).or_insert_with(|| {
        std::fs::read_to_string(&path).map(|s| s.lines().count() as u64).unwrap_or(0)
    });
    *n += 1;
    if *n > 5000 {
        if let Ok(text) = std::fs::read_to_string(&path) {
            let keep: Vec<&str> = text.lines().collect();
            let keep = &keep[keep.len().saturating_sub(4000)..];
            let _ = std::fs::write(&path, keep.join("\n") + "\n");
        }
        *n = 4000;
    }
}

#[tokio::main]
async fn main() {
    let n: usize = std::env::args().nth(1).and_then(|s| s.parse().ok()).unwrap_or(1);
    let host = std::env::args().nth(2).unwrap_or_else(|| "127.0.0.1".into());
    let prefix = std::env::var("BOT_PREFIX").unwrap_or_else(|_| "rs".into());
    // MSA_EMAIL=<email>: sign in with a Microsoft account via azalea-auth's
    // device-code flow (prints "Go to <url> and enter the code <code>" on
    // stdout, then waits for the user to link on another device). The email is
    // only the cache key; the refresh token is cached in <home>/.minecraft/
    // azalea-auth.json so later runs sign in silently. One account only.
    let accounts: Vec<Account> = if let Ok(email) = std::env::var("MSA_EMAIL") {
        eprintln!("msa: signing in with a Microsoft account (cache key {email})");
        match Account::microsoft(&email).await {
            Ok(a) => {
                eprintln!("msa: signed in as {}", a.username);
                vec![a]
            }
            Err(e) => {
                eprintln!("msa: sign-in failed: {e}");
                return;
            }
        }
    } else {
        (0..n)
            .map(|i| Account::offline(&format!("{prefix}{i}")))
            .collect()
    };
    // BOT_NAMES=name1,name2: exact usernames instead of prefix+index (own-account tests)
    let accounts: Vec<Account> = match std::env::var("BOT_NAMES") {
        Ok(v) if !v.is_empty() => v.split(',').map(|n| Account::offline(n.trim())).collect(),
        _ => accounts,
    };
    OWN_NAMES
        .set(accounts.iter().map(|a| a.username.clone()).collect())
        .ok();
    if let Ok(url) = std::env::var("WEBHOOK_URL") {
        let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
        WEBHOOK_TX.set(tx).ok();
        tokio::spawn(webhook_consumer(url, rx));
    }
    ACCOUNTS.set(accounts.clone()).ok();
    DEFAULT_HOST.set(host.clone()).ok();
    if std::env::var("WEBUI").ok().as_deref() == Some("1") {
        webui::seed(accounts.iter().map(|a| (a.username.clone(), host.clone())).collect());
        let port: u16 = std::env::var("WEBUI_PORT").ok().and_then(|v| v.parse().ok()).unwrap_or(8765);
        tokio::spawn(webui::serve(port));
        eprintln!("webui: serving on 127.0.0.1:{port}");
    }
    if let Ok(dir) = std::env::var("CHAT_LOG_DIR") {
        std::fs::create_dir_all(&dir).ok();
    }
    // F5: if a window is configured and it is closed right now, wait for it.
    if let Some(w) = schedule_window() {
        while !in_window(w, now_minutes()) {
            eprintln!("schedule: outside the online window, waiting");
            tokio::time::sleep(std::time::Duration::from_secs(10)).await;
        }
    }
    if accounts.is_empty() {
        // WEBUI mode with 0 startup bots: serve the UI and idle until bots
        // are added from it (the UI spawns clients itself).
        eprintln!("webui: no startup accounts; bots are added from the UI");
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(3600)).await;
        }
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

/// Spawn-time features (F4 join command, F7 spam, F10 goto, F9 autoclick).
/// Called ~2 s after Event::Login (0.11.0 has no Event::Spawn).
async fn on_spawned(bot: Client) {
    if let Ok(cmds) = std::env::var("JOIN_CMD") {
        for cmd in cmds.split(';').filter(|c| !c.is_empty()) {
            bot.chat(cmd);
        }
    }
    if let (Ok(msgs), Ok(secs)) = (std::env::var("SPAM_MESSAGES"), std::env::var("SPAM_SECS")) {
        let messages: Vec<String> = msgs.split('|').map(|s| s.to_string()).collect();
        if !messages.is_empty() {
            tokio::spawn(spam_loop(bot.clone(), messages, secs));
        }
    }
    if let Ok(rel) = std::env::var("GOTO_REL") {
        let parts: Vec<f64> = rel.split(',').filter_map(|s| s.trim().parse().ok()).collect();
        if parts.len() == 3 {
            // position can be Vec3::ZERO right after Login; wait for the real one
            let mut base = bot.position();
            for _ in 0..40 {
                if base != azalea::Vec3::ZERO {
                    break;
                }
                tokio::time::sleep(std::time::Duration::from_millis(500)).await;
                base = bot.position();
            }
            let p = base + azalea::Vec3::new(parts[0], parts[1], parts[2]);
            eprintln!("goto: from {base:?} to {p:?}");
            bot.goto(azalea::pathfinder::goals::BlockPosGoal(azalea::BlockPos::new(
                p.x as i32,
                p.y as i32,
                p.z as i32,
            )));
        }
    }
    if let Ok(spec) = std::env::var("GUI_STEPS") {
        tokio::spawn(gui_join(bot.clone(), spec));
    }
    if let Ok(path) = std::env::var("MACRO_FILE") {
        tokio::spawn(macro_run(bot.clone(), path));
    }
    if std::env::var("MACROS_FILE").is_ok() {
        tmacro_trigger(&bot, "join", None);
        tmacro_timers(&bot);
    }
    if std::env::var("INV_EQUIP").is_ok()
        || std::env::var("INV_DROP_SLOT").is_ok()
        || std::env::var("CHEST_TAKE").is_ok()
        || std::env::var("INV_CRAFT").is_ok()
        || std::env::var("VILLAGER_TRADE").is_ok()
    {
        tokio::spawn(inv_actions(bot.clone()));
    }
    if std::env::var("CONTROL").ok().as_deref() == Some("1") {
        ctrl_register(&bot);
        tokio::spawn(ctrl_state_loop(bot.clone()));
    }
    if std::env::var("PHYSICS").ok().as_deref() == Some("0") {
        bot.ecs
            .lock()
            .entity_mut(bot.entity)
            .insert(azalea::physics::NoPhysics);
        eprintln!("physics: disabled (PHYSICS=0)");
    }
    if std::env::var("AUTOEAT").ok().as_deref() == Some("1")
        || std::env::var("WEBUI").ok().as_deref() == Some("1")
    {
        tokio::spawn(autoeat_loop(bot.clone()));
    }
    if let Ok(cps) = std::env::var("AUTOCLICK_CPS") {
        let cps: u64 = cps.parse().unwrap_or(5);
        tokio::spawn(autoclick_loop(bot.clone(), cps));
    }
}

fn park_mode() -> bool {
    std::env::var("CAPTCHA_PARK").ok().as_deref() == Some("1")
}

/// Per-bot last login time, for the fresh-join map-captcha heuristic.
/// True when the bot's latest join happened at or after `since`, so a stale
/// join from a previous session does not fool the connect watchdog.
pub(crate) fn joined_since(name: &str, since: std::time::Instant) -> bool {
    JOINED_AT
        .get()
        .and_then(|m| m.lock().unwrap().get(name).copied())
        .map(|t| t >= since)
        .unwrap_or(false)
}

static JOINED_AT: std::sync::OnceLock<Mutex<HashMap<String, std::time::Instant>>> =
    std::sync::OnceLock::new();

pub(crate) fn join_opts_from_env() -> azalea::JoinOpts {
    let mut opts = azalea::JoinOpts::new();
    if let Ok(p) = std::env::var("PROXY") {
        let addr: std::net::SocketAddr = p.parse().expect("PROXY must be ip:port");
        opts = opts.proxy(azalea::protocol::connect::Proxy::new(addr, None));
        eprintln!("proxy: routing server connections through socks5://{addr}");
    }
    opts
}

pub(crate) async fn handle(bot: Client, event: Event, _s: State) -> anyhow::Result<()> {
    match event {
        Event::Init => {
            PLAY_PKTS
                .get_or_init(|| Mutex::new(HashMap::new()))
                .lock()
                .unwrap()
                .insert(webui::cfg_name(&bot.profile.name), 0);
            // Client created: tcp + handshake + login accepted by the server,
            // the world just has not loaded yet.
            webui::log_push(&bot.profile.name, "system", "[*] Login accepted by the server, entering world...");
        }
        Event::Login => {
            alert(format!("joined: {}", bot.profile.name));
            webui::log_push(
                &bot.profile.name,
                "system",
                &format!("[*] Spawned as {} · MC 1.21.4", bot.profile.name),
            );
            webui::log_push(&bot.profile.name, "system", "joined");
            JOINED_AT
                .get_or_init(|| Mutex::new(HashMap::new()))
                .lock()
                .unwrap()
                .insert(webui::cfg_name(&bot.profile.name), std::time::Instant::now());
            // SINGLE_RUN=1: no hello chat, spawn features only on the first Login
            // (a proxy transfer sends a second Login), logins counted on stderr.
            let single = std::env::var("SINGLE_RUN").ok().as_deref() == Some("1");
            static LOGINS: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
            let nth = LOGINS.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
            if single {
                eprintln!("event: login #{nth}");
            }
            if !park_mode() && !(single && nth > 1) {
                if !single {
                    bot.chat(&format!("hello from rust bot {}", bot.profile.name));
                }
                // 0.11.0 has no Event::Spawn; wait 2 s after Login so the bot
                // is in the world before running spawn-time features.
                let bot2 = bot.clone();
                tokio::spawn(async move {
                    tokio::time::sleep(std::time::Duration::from_secs(2)).await;
                    on_spawned(bot2).await;
                });
            }
            if std::env::var("POS_LOG").ok().as_deref() == Some("1") {
                let b = bot.clone();
                tokio::spawn(async move {
                    for _ in 0..200 {
                        let pp = b.position();
                        eprintln!("pos: {:?}", pp);
                        {
                            let w = b.world();
                            let w = w.read();
                            let (bx, bz) = (pp.x.floor() as i32, pp.z.floor() as i32);
                            let by = pp.y.floor() as i32;
                            let col: Vec<String> = (by - 4..=by)
                                .map(|y| format!("{y}:{:?}", w.get_block_state(&azalea::BlockPos::new(bx, y, bz))))
                                .collect();
                            eprintln!("col: {}", col.join(" "));
                        }
                        tokio::time::sleep(std::time::Duration::from_millis(250)).await;
                    }
                });
            }
            if std::env::var("ANTIAFK").ok().as_deref() == Some("1")
                || std::env::var("WEBUI").ok().as_deref() == Some("1")
            {
                tokio::spawn(antiafk_loop(bot));
            }
        }
        Event::Chat(m) => {
            let text = m.message().to_string();
            chat_history_log(&bot.profile.name, &text);
            // Push the ANSI-rendered component so the console can show the
            // server's own colors (the app converts the escape codes to
            // spans); plain `text` stays for captcha matching and history.
            webui::log_push(&bot.profile.name, "chat", &m.message().to_ansi());
            let _ = chat_tx().send((bot.profile.name.clone(), text.clone()));
            {
                // Captcha / verification challenge: flag the bot for the web
                // UI regardless of park mode. The bot never answers itself.
                let l = text.to_lowercase();
                if l.contains("captcha")
                    || l.contains("verif")
                    || l.contains("displayed on the map")
                    || l.contains("sonar")
                    // A wrong typed answer must bring the banner back: the
                    // submit endpoint hides it optimistically, and without
                    // this the bot sits in limbo with no way to retry.
                    || l.contains("wrong answer")
                {
                    webui::set_needs_human(&bot.profile.name, true);
                }
            }
            if std::env::var("CHAT_STDERR").ok().as_deref() == Some("1") {
                eprintln!("chat: {text}");
            }
            if std::env::var("MACROS_FILE").is_ok() {
                tmacro_trigger(&bot, "chat", Some(&text));
            }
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
        Event::Packet(pkt) => {
            {
                let name = webui::cfg_name(&bot.profile.name);
                let mut m = PLAY_PKTS
                    .get_or_init(|| Mutex::new(HashMap::new()))
                    .lock()
                    .unwrap();
                let n = m.entry(name.clone()).or_insert(0);
                *n += 1;
                if *n == 1 {
                    drop(m);
                    webui::log_push(&name, "system", "play: first packets arriving (server moved us past configuration)");
                }
            }
            // Surface the server's title/subtitle/action-bar messages in the
            // console too, like the Node client does (Sonar & friends talk
            // through the action bar).
            match &*pkt {
                azalea::protocol::packets::game::ClientboundGamePacket::SetActionBarText(p) => {
                    webui::log_push(&bot.profile.name, "chat", &p.text.to_ansi());
                }
                azalea::protocol::packets::game::ClientboundGamePacket::SetTitleText(p) => {
                    webui::log_push(&bot.profile.name, "chat", &format!("[Title] {}", p.text.to_ansi()));
                }
                azalea::protocol::packets::game::ClientboundGamePacket::SetSubtitleText(p) => {
                    webui::log_push(&bot.profile.name, "chat", &format!("[Subtitle] {}", p.text.to_ansi()));
                }
                _ => {}
            }
            if let azalea::protocol::packets::game::ClientboundGamePacket::OpenScreen(p) = &*pkt {
                WIN_TITLE
                    .get_or_init(|| Mutex::new(HashMap::new()))
                    .lock()
                    .unwrap()
                    .insert(bot.profile.name.clone(), p.title.to_string());
            }
            if let azalea::protocol::packets::game::ClientboundGamePacket::MapItemData(p) = &*pkt {
                webui::map_store(&bot.profile.name, p);
                // Catch-all for map captchas whose prompt text matches none of
                // the chat keywords: a map image arriving right after join is
                // a verification challenge (Sonar & friends). A stray cosmetic
                // map only raises a dismissible banner.
                let fresh = JOINED_AT
                    .get_or_init(|| Mutex::new(HashMap::new()))
                    .lock()
                    .unwrap()
                    .get(&webui::cfg_name(&bot.profile.name))
                    .map(|t| t.elapsed() < std::time::Duration::from_secs(90))
                    .unwrap_or(false);
                if fresh {
                    webui::set_needs_human(&bot.profile.name, true);
                }
            }
            if std::env::var("PKT_NAMES").ok().as_deref() == Some("1") {
                let d = format!("{:?}", pkt);
                for key in ["Login", "StartConfiguration", "Respawn", "Disconnect", "CustomPayload", "Transfer", "ResourcePack", "Title", "OpenScreen"] {
                    if d.starts_with(key) {
                        let d: String = d.chars().take(160).collect();
                        eprintln!("pkt: {d}");
                        break;
                    }
                }
            }
            if std::env::var("POS_LOG").ok().as_deref() == Some("1") {
                let d = format!("{:?}", pkt);
                let lim = if d.starts_with("SectionBlocksUpdate") { 4000 } else { 260 };
                let d: String = d.chars().take(lim).collect();
                eprintln!("pkt: {d}");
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
            if let Some(w) = schedule_window() {
                let name = bot.profile.name.clone();
                if !in_window(w, now_minutes()) && !sched_is_off(&name) {
                    eprintln!("schedule: window closed, {name} logging out");
                    alert(format!("schedule-off: {name} logged out (window closed)"));
                    sched_mark_off(&name);
                    bot.disconnect();
                    return Ok(());
                }
            }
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
            if std::env::var("MACROS_FILE").is_ok() {
                tmacro_trigger(&bot, "death", None);
            }
            if std::env::var("STOP_ON_HIT").ok().as_deref() == Some("1") {
                mark_stopped(&bot.profile.name);
            }
        }
        Event::Disconnect(reason) => {
            eprintln!("{} disconnected: {:?}", bot.profile.name, reason);
            match &reason {
                Some(r) => webui::log_push(
                    &bot.profile.name,
                    "error",
                    &format!("[!] Kicked: {}", r.to_string()),
                ),
                None => webui::log_push(
                    &bot.profile.name,
                    "error",
                    "[!] Disconnected: connection lost",
                ),
            }
            // Drop the dead client: azalea panics ("no inventory", missing
            // components) when inventory/health APIs run on a disconnected
            // client, and the web UI must get "bot is not running" instead.
            if let Some(m) = CTRL_BOTS.get() {
                m.lock().unwrap().remove(&bot.profile.name);
            }
            alert(format!("disconnected: {} ({:?})", bot.profile.name, reason));
            if !park_mode() {
                webui::request_reconnect(&bot.profile.name);
            }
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
        if !webui::toggle_get(&bot.profile.name, "antiAfkEnabled") {
            continue;
        }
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
        if SWARM.get().is_none() {
            SWARM.set(swarm.clone()).ok();
            if let Some(w) = schedule_window() {
                tokio::spawn(schedule_loop(w));
            }
        }
        if std::env::var("RECONNECT").ok().as_deref() == Some("1")
            && !park_mode()
            && !is_stopped(&account.username)
            && !sched_is_off(&account.username)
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
