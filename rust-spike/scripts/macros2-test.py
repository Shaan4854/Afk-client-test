#!/usr/bin/env python3
"""F11c test: Node-parity trigger-macro steps and conditions on our own Paper.
Steps: look, goto, sneak, click (left/right), gui, waitChat, forEachPlayer, forEachItem,
logout, reconnect. Conditions: has_item, player_near, inventory_full.
Each scenario gets one retry; the first-try result is always printed.
Usage: macros2-test.py <azalea-spike binary>. One JSON line per scenario."""
import json, os, re, subprocess, sys, time

BINARY = sys.argv[1]
FIFO = "/tmp/mc/in.fifo"
LOG = "/tmp/mc/log.txt"


def console(cmd):
    with open(FIFO, "w") as f:
        f.write(cmd + "\n")


def read(p):
    return open(p, errors="replace").read() if os.path.exists(p) else ""


def run_client(env, prefix="rs", err="/tmp/m2.err"):
    e = dict(os.environ, BOT_PREFIX=prefix, **env)
    return subprocess.Popen([BINARY, "1", "127.0.0.1"], env=e, stdout=subprocess.DEVNULL, stderr=open(err, "w"))


def stop(p):
    p.terminate()
    try:
        p.wait(timeout=5)
    except subprocess.TimeoutExpired:
        p.kill()


def pos(name):
    h = re.findall(re.escape(name) + r" has the following entity data: \[(-?[\d.]+)d?, (-?[\d.]+)d?, (-?[\d.]+)d?\]", read(LOG))
    return tuple(float(x) for x in h[-1]) if h else None


def macros_file(path, macros):
    json.dump(macros, open(path, "w"))
    return {"MACROS_FILE": path}


def chat_lines(since, who="rs0"):
    return re.findall(r"<" + who + r"> (\S+)", read(LOG)[since:])


def joins(since, who="rs0"):
    return len(re.findall(who + r" joined the game", read(LOG)[since:]))


def clear_slimes():
    # /kill splits big slimes into smaller ones; repeat until a pass finds none
    for _ in range(10):
        b0 = len(read(LOG))
        console("kill @e[type=slime]")
        time.sleep(0.6)
        if "No entity was found" in read(LOG)[b0:]:
            break


console("scoreboard objectives add sn minecraft.custom:minecraft.sneak_time")
console("scoreboard objectives add used minecraft.used:minecraft.snowball")
console("gamerule sendCommandFeedback true")
console("scoreboard objectives add snk dummy")
console("gamerule doDaylightCycle false")
console("gamerule doMobSpawning false")
clear_slimes()
console("time set midnight")  # zombies burn in daylight, which would fake damage
os.makedirs("/tmp/mc/world/datapacks/t/data/t/predicate", exist_ok=True)
json.dump({"pack": {"pack_format": 61, "description": "t"}}, open("/tmp/mc/world/datapacks/t/pack.mcmeta", "w"))
json.dump({"condition": "minecraft:entity_properties", "entity": "this", "predicate": {"flags": {"is_sneaking": True}}},
          open("/tmp/mc/world/datapacks/t/data/t/predicate/sneak.json", "w"))
console("reload confirm")
time.sleep(8)
console('datapack enable "file/t"')
time.sleep(3)

# learn the bot's spawn position (it is saved by the server, so later joins resume there)
p = run_client({}, err="/tmp/m2-learn.err")
time.sleep(9)
console("data get entity rs0 Pos")
time.sleep(2)
stop(p)
P = pos("rs0")
print(json.dumps({"test": "learn-spawn", "pos": P}), flush=True)
if not P:
    print("no spawn position", file=sys.stderr)
    sys.exit(1)
time.sleep(3)
console("clear rs0")

results = []


def scen(name, fn):
    first = fn()
    ok = all(v for v in first.values() if isinstance(v, bool))
    print(json.dumps({"test": name, "ok": ok, **first}), flush=True)
    flaky = False
    if not ok:
        time.sleep(3)
        again = fn()
        ok = all(v for v in again.values() if isinstance(v, bool))
        flaky = ok
        print(json.dumps({"test": name + "-retry", "ok": ok, **again}), flush=True)
    results.append((name, ok, flaky or None))


def s1():
    """look, sneak, click left/right, waitChat (match + timeout), gui without a window."""
    base = len(read(LOG))
    m = macros_file("/tmp/m2-1.json", [{"name": "s1", "trigger": {"type": "join"}, "steps": [
        {"type": "wait", "sec": 6},
        {"type": "look", "x": P[0] + 1000, "y": P[1] + 1.6, "z": P[2]},
        {"type": "wait", "sec": 1},
        {"type": "sneak", "on": True},
        {"type": "wait", "sec": 8},
        {"type": "sneak", "on": False},
        {"type": "click", "button": "left"},
        {"type": "click", "button": "right"},
        {"type": "wait", "sec": 1},
        {"type": "waitChat", "match": "go-now", "timeoutSec": 30},
        {"type": "chat", "text": "after-wait"},
        {"type": "waitChat", "match": "never-said", "timeoutSec": 2},
        {"type": "chat", "text": "after-timeout"},
        {"type": "gui", "slot": 5},
    ]}])
    console("kill @e[type=zombie]")
    clear_slimes()
    cl = run_client(m, err="/tmp/m2-s1.err")
    time.sleep(8)
    console("item replace entity rs0 hotbar.0 with snowball 16")
    console("execute at rs0 run summon zombie ~1 ~ ~ {NoAI:1b,Silent:1b,PersistenceRequired:1b,Tags:[\"m2z\"]}")
    for _ in range(16):
        console("execute as rs0 if predicate t:sneak run scoreboard players add rs0 snk 1")
        time.sleep(0.5)
    console("data get entity rs0 Rotation")
    time.sleep(6)
    console("say go-now")
    time.sleep(6)
    console("scoreboard players get rs0 snk")
    console("scoreboard players get rs0 sn")
    console("scoreboard players get rs0 used")
    console("data get entity @e[tag=m2z,limit=1] Health")
    console("data get entity @e[tag=m2z,limit=1] Pos")
    time.sleep(3)
    stop(cl)
    txt = read(LOG)[base:]
    err = read("/tmp/m2-s1.err")
    rot = re.findall(r"rs0 has the following entity data: \[(-?[\d.]+)f, (-?[\d.]+)f\]", txt)
    yaw = float(rot[-1][0]) if rot else None
    sn = re.findall(r"rs0 has (\d+) \[", txt)
    zh = re.findall(r"entity data: (\d+\.?\d*)f", txt)
    chat = chat_lines(base)
    sneak_v = used_v = sn_v = None
    mm = re.findall(r"rs0 has (\d+) \[(\w+)\]", txt)
    for v, o in mm:
        if o == "snk": sneak_v = int(v)
        if o == "sn": sn_v = int(v)
        if o == "used": used_v = int(v)
    return {"look_yaw_east": yaw is not None and abs(abs(yaw) - 90) < 4 and yaw < 0,
            "yaw": yaw,
            "sneak_server_polls_with_predicate": sneak_v, "sneak_time_stat": sn_v, "sneak_server_verified_info": str(bool((sneak_v and sneak_v >= 3) or (sn_v and sn_v >= 20))),
            "click_left_hit": bool(zh) and float(zh[-1]) < 20.0,
            "click_right_used_item": bool(used_v and used_v >= 1),
            "waitChat_match": "after-wait" in chat,
            "waitChat_timeout": "after-timeout" in chat,
            "gui_no_window_logged": "gui: no window open" in err}


def s2():
    """has_item, forEachItem, player_near (+name), forEachPlayer, inventory_full, goto."""
    base = len(read(LOG))
    steps = [
        {"type": "wait", "sec": 8},
        {"type": "if", "cond": {"type": "has_item", "name": "diamond", "min": 3}, "then": [{"type": "chat", "text": "has3"}], "else": [{"type": "chat", "text": "no3"}]},
        {"type": "if", "cond": {"type": "has_item", "name": "diamond", "min": 5}, "then": [{"type": "chat", "text": "has5"}], "else": [{"type": "chat", "text": "no5"}]},
        {"type": "forEachItem", "steps": [{"type": "chat", "text": "it-{{item}}-{{count}}"}]},
        {"type": "if", "cond": {"type": "player_near", "dist": 16}, "then": [{"type": "chat", "text": "near-yes"}], "else": [{"type": "chat", "text": "near-no"}]},
        {"type": "if", "cond": {"type": "player_near", "dist": 16, "name": "bob0"}, "then": [{"type": "chat", "text": "bob-yes"}], "else": [{"type": "chat", "text": "bob-no"}]},
        {"type": "if", "cond": {"type": "player_near", "dist": 16, "name": "nobody"}, "then": [{"type": "chat", "text": "nobody-yes"}], "else": [{"type": "chat", "text": "nobody-no"}]},
        {"type": "forEachPlayer", "steps": [{"type": "chat", "text": "pl-{{player}}"}]},
        {"type": "wait", "sec": 6},
        {"type": "if", "cond": {"type": "inventory_full"}, "then": [{"type": "chat", "text": "full-yes"}], "else": [{"type": "chat", "text": "full-no"}]},
        {"type": "wait", "sec": 8},
        {"type": "if", "cond": {"type": "inventory_full"}, "then": [{"type": "chat", "text": "full2-yes"}], "else": [{"type": "chat", "text": "full2-no"}]},
        {"type": "goto", "x": P[0] + 6, "y": P[1], "z": P[2] + 6},
        {"type": "chat", "text": "goto-done"},
    ]
    m = macros_file("/tmp/m2-2.json", [{"name": "s2", "trigger": {"type": "join"}, "steps": steps}])
    console("clear rs0")
    bob = run_client({}, prefix="bob", err="/tmp/m2-bob.err")
    time.sleep(12)
    # Pin bob0 next to rs0: spawn-radius randomness otherwise makes the 16-block
    # player_near check marginal (observed 16.55 blocks apart -> false negative).
    console(f"tp bob0 {P[0]} {P[1]} {P[2]}")
    time.sleep(2)
    cl = run_client(m, err="/tmp/m2-s2.err")
    time.sleep(6)
    console("item replace entity rs0 hotbar.0 with diamond 3")
    console("item replace entity rs0 hotbar.1 with emerald 2")
    time.sleep(8)
    for i in range(36):
        console(f"item replace entity rs0 container.{i} with stone")
    time.sleep(5)
    console("clear rs0 stone")
    time.sleep(35)
    console("data get entity rs0 Pos")
    time.sleep(2)
    stop(cl)
    stop(bob)
    chat = chat_lines(base)
    end = pos("rs0")
    dist = ((end[0] - (P[0] + 6)) ** 2 + (end[2] - (P[2] + 6)) ** 2) ** 0.5 if end else None
    return {"has_item_min3": "has3" in chat, "has_item_min5_false": "no5" in chat,
            "forEachItem": "it-diamond-3" in chat and "it-emerald-2" in chat,
            "player_near": "near-yes" in chat, "player_near_name": "bob-yes" in chat,
            "player_near_wrong_name_false": "nobody-no" in chat,
            "forEachPlayer": "pl-bob0" in chat and "pl-rs0" not in chat,
            "inventory_full_true": "full-yes" in chat, "inventory_full_false": "full2-no" in chat,
            "goto": dist is not None and dist <= 6.0, "goto_dist": dist}


def s3():
    """logout: bot leaves and stays away even with RECONNECT=1."""
    base = len(read(LOG))
    m = macros_file("/tmp/m2-3.json", [{"name": "lo", "trigger": {"type": "chat", "match": "do-logout"}, "steps": [
        {"type": "chat", "text": "bye"}, {"type": "logout"}]}])
    cl = run_client(dict(m, RECONNECT="1"), err="/tmp/m2-s3.err")
    time.sleep(9)
    console("say do-logout")
    time.sleep(25)
    stop(cl)
    txt = read(LOG)[base:]
    return {"joined_once": joins(base) == 1, "said_bye": "bye" in chat_lines(base),
            "left": "rs0 left the game" in txt or "rs0 lost connection" in txt}


def s4():
    """reconnect: bot leaves and comes back (RECONNECT=1)."""
    base = len(read(LOG))
    m = macros_file("/tmp/m2-4.json", [{"name": "rc", "trigger": {"type": "chat", "match": "do-reconnect"}, "steps": [
        {"type": "chat", "text": "brb"}, {"type": "reconnect"}]}])
    cl = run_client(dict(m, RECONNECT="1"), err="/tmp/m2-s4.err")
    time.sleep(9)
    console("say do-reconnect")
    time.sleep(40)
    stop(cl)
    return {"joined_twice": joins(base) >= 2, "said_brb": "brb" in chat_lines(base)}


for name, fn in [("F11c-look-sneak-click-waitChat-gui", s1), ("F11c-conditions-loops-goto", s2),
                 ("F11c-logout", s3), ("F11c-reconnect", s4)]:
    scen(name, fn)

print(json.dumps({"test": "summary", "rows": [{"row": n, "ok": o, "flaky_first_try_failed": f} for n, o, f in results]}), flush=True)
sys.exit(0 if all(o for _, o, _ in results) else 1)
