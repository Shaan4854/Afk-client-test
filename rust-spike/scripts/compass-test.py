#!/usr/bin/env python3
"""F11d test: simple menu macros against a fake lifesteal-server compass (test-only AfkTestKit plugin,
bots named Cmp*: hotbar 0 = cobblestone selected, hotbar 4 = "Server Compass"; right-clicking the
compass opens "Game Menu" with Survival / Lifesteal / Practice / two "Kit" items differing by lore).
Steps under test: select, useItem, waitWindow, guiClick (name, lore), openMenuAndClick, click left auto-aim.
Own local Paper only. Usage: compass-test.py <azalea-spike binary>. One JSON line per scenario, first try always printed."""
import json, os, re, subprocess, sys, threading, time

BINARY = sys.argv[1]
FIFO = "/tmp/mc/in.fifo"
LOG = "/tmp/mc/log.txt"


def console(cmd):
    with open(FIFO, "w") as f:
        f.write(cmd + "\n")


def read(p):
    return open(p, errors="replace").read() if os.path.exists(p) else ""


def count(pat, since=0):
    return len(re.findall(pat, read(LOG)[since:]))


def run_macro(steps, tag, prefix="Cmp", wait=20, extra=None, env_extra=None):
    path = f"/tmp/cmp-{tag}.json"
    json.dump([{"name": tag, "trigger": {"type": "join"}, "steps": steps}], open(path, "w"))
    err = f"/tmp/cmp-{tag}.err"
    env = dict(os.environ, BOT_PREFIX=prefix, MACROS_FILE=path, **(env_extra or {}))
    base = len(read(LOG))
    p = subprocess.Popen([BINARY, "1", "127.0.0.1"], env=env, stdout=subprocess.DEVNULL, stderr=open(err, "w"))
    if extra:
        extra(base)
    time.sleep(wait)
    p.terminate()
    try:
        p.wait(timeout=5)
    except subprocess.TimeoutExpired:
        p.kill()
    time.sleep(2)
    return base, read(err)


results = []


def scen(name, fn):
    first = fn()
    ok = all(v for v in first.values() if isinstance(v, bool))
    print(json.dumps({"test": name, "ok": ok, **first}), flush=True)
    flaky = None
    if not ok:
        time.sleep(3)
        again = fn()
        ok = all(v for v in again.values() if isinstance(v, bool))
        flaky = ok
        print(json.dumps({"test": name + "-retry", "ok": ok, **again}), flush=True)
    results.append((name, ok, flaky))


def a_all_in_one():
    base, err = run_macro([{"type": "wait", "sec": 3},
                           {"type": "openMenuAndClick", "item": "compass", "option": "Lifesteal", "timeoutSec": 10}], "a")
    return {"menu_opened": count(r"CMP-OPENED Cmp0", base) == 1,
            "lifesteal_clicked_on_server": count(r"CMP-OK Cmp0 lifesteal", base) == 1,
            "client_done": "openMenuAndClick done" in err}


def b_steps():
    base, err = run_macro([{"type": "wait", "sec": 3},
                           {"type": "select", "item": "Server Compass"},
                           {"type": "useItem"},
                           {"type": "waitWindow", "timeoutSec": 8},
                           {"type": "guiClick", "item": "Kit", "lore": "Mage"}], "b")
    return {"select_by_name": "select hotbar slot 4" in err,
            "window_waited": "waitWindow opened" in err,
            "lore_click_server_saw_mage": count(r"CMP-KIT Cmp0 Mage", base) == 1,
            "warrior_not_clicked": count(r"CMP-KIT Cmp0 Warrior", base) == 0}


def c_useitem_by_name_and_option_by_lore():
    base, err = run_macro([{"type": "wait", "sec": 3},
                           {"type": "useItem", "item": "compass"},
                           {"type": "guiClick", "lore": "Duels", "timeoutSec": 8}], "c")
    return {"useItem_selected_compass": "select hotbar slot 4" in err,
            "lore_only_click": count(r"CMP-CLICK Cmp0 slot=14 item=Practice", base) == 1}


def d_negative():
    base, err = run_macro([{"type": "wait", "sec": 3},
                           {"type": "select", "slot": 0},
                           {"type": "useItem"},
                           {"type": "wait", "sec": 1},
                           {"type": "useItem", "item": "banana"},
                           {"type": "openMenuAndClick", "item": "compass", "option": "Nonexistent", "timeoutSec": 4}], "d")
    return {"missing_item_reports": "not in hotbar" in err,
            "missing_option_clicks_nothing": count(r"CMP-CLICK Cmp0", base) == 0,
            "missing_option_reported": "guiClick not found" in err and "openMenuAndClick failed" in err,
            "held_cobble_does_not_open_menu": count(r"CMP-USE Cmp0 held=COBBLESTONE", base) >= 1}


def e_autoaim():
    console("gamerule doDaylightCycle false")
    console("time set midnight")
    console("gamerule doMobSpawning false")
    console("kill @e[type=zombie]")
    console("kill @e[type=!player]")
    # /kill splits big slimes into smaller ones; repeat until a pass finds none,
    # otherwise tiny slimes swarm the bot and soak up the click-left attacks
    for _ in range(10):
        b0 = len(read(LOG))
        console("kill @e[type=slime]")
        time.sleep(0.6)
        if "No entity was found" in read(LOG)[b0:]:
            break

    def spawn(base):
        # wait for THIS run's bot to join (the log accumulates across scenarios, so an
        # unscoped check passes instantly on old join lines and summons before the new
        # bot is online), then spawn behind it (default yaw faces +z)
        t0 = time.time()
        while time.time() - t0 < 40:
            if "Cmp0 joined the game" in read(LOG)[base:]:
                break
            time.sleep(1)
        time.sleep(1)
        # Arena hygiene: superflat slimes spawn during the 18s macro wait and
        # have slain the fresh bot 3s after join (n132), and a leftover cz
        # zombie from a previous try steals the auto-aim. Keep the bot
        # invulnerable, keep exactly one zombie, keep killing slimes through
        # the wait so the nearest hostile at click time is always the zombie.
        console("effect give Cmp0 minecraft:resistance 1000000 4 true")
        console("kill @e[tag=cz]")
        console("kill @e[type=slime]")
        console("execute at Cmp0 run summon zombie ~ ~ ~-2.5 {NoAI:1b,Silent:1b,PersistenceRequired:1b,Tags:[\"cz\"]}")
        for _ in range(8):
            time.sleep(2)
            console("kill @e[type=slime]")
        time.sleep(1)
        console("data get entity @e[tag=cz,limit=1] Health")
        console("data get entity @e[tag=cz,limit=1] Pos")
    base, err = run_macro([{"type": "wait", "sec": 18},
                           {"type": "click", "button": "left"},
                           {"type": "wait", "sec": 1},
                           {"type": "click", "button": "left"}], "e", wait=28, extra=spawn)
    console("data get entity @e[tag=cz,limit=1] Health")
    # Evidence for the intermittent aimed-but-no-damage failures: where the
    # server thinks the bot and the zombie are at click time (reach desync?)
    console("data get entity Cmp0 Pos")
    console("data get entity @e[tag=cz,limit=1] Pos")
    time.sleep(2)
    seg = read(LOG)[base:]
    hs = re.findall(r"entity data: (\d+\.?\d*)f", seg)
    poss = re.findall(r"entity data: \[([^\]]+)\]", seg)
    return {"auto_aimed": "auto-aim" in err, "health_before_after": [float(x) for x in hs[:1]] + [float(x) for x in hs[-1:]],
            "zombie_damaged": len(hs) >= 2 and float(hs[-1]) < float(hs[0]),
            "positions_at_click": poss[-2:]}


def f_autoeat():
    def drain(_base):
        time.sleep(7)
        console("item replace entity rs0 hotbar.2 with bread 5")
        console("effect give rs0 minecraft:hunger 20 255 true")
    base, err = run_macro([{"type": "wait", "sec": 1}], "f", prefix="rs", wait=26, extra=drain, env_extra={"AUTOEAT": "1"})
    m = re.findall(r"autoeat: bread left=(\d+)", err)
    left = int(m[-1]) if m else None
    return {"autoeat_logged": "autoeat: eating bread" in err, "bread_left": left if left is not None else -1,
            "bread_consumed": left is not None and left < 5}


def g_control_channel():
    """F14: CONTROL=1 stdin/stdout channel the app uses: @@STATE window pushes, JSON click/close/select/use."""
    err = "/tmp/cmp-g.err"
    env = dict(os.environ, BOT_PREFIX="Cmp", CONTROL="1")
    base = len(read(LOG))
    p = subprocess.Popen([BINARY, "1", "127.0.0.1"], env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                         stderr=open(err, "w"), text=True, bufsize=1)
    states = []

    def rd():
        for line in p.stdout:
            if line.startswith("@@STATE "):
                try:
                    states.append(json.loads(line[8:]))
                except Exception:
                    pass
    threading.Thread(target=rd, daemon=True).start()

    def send(c):
        p.stdin.write(json.dumps(c) + "\n")
        p.stdin.flush()

    def latest():
        return states[-1] if states else None

    def wait_state(pred, sec):
        for _ in range(sec):
            s = latest()
            if s and pred(s):
                return s
            time.sleep(1)
        return latest()

    time.sleep(8)
    send({"cmd": "state"})
    time.sleep(2)
    s0 = latest()
    send({"cmd": "use", "item": "compass"})
    menu = wait_state(lambda s: s.get("window") != 0, 25)
    by_name = {}
    if menu:
        for it in menu.get("slots", []):
            by_name.setdefault(it.get("name"), it)
    lif = by_name.get("Lifesteal")
    if lif:
        send({"cmd": "click", "slot": lif["i"], "button": "left"})
    time.sleep(3)
    prac = by_name.get("Practice")
    if prac:
        send({"cmd": "click", "slot": prac["i"], "button": "right"})
    time.sleep(3)
    surv = by_name.get("Survival")
    if surv:
        send({"cmd": "click", "slot": surv["i"], "button": "shift"})
    time.sleep(3)
    kit = None
    for it in (menu or {}).get("slots", []):
        if it.get("name") == "Kit" and any("Mage" in l for l in it.get("lore", [])):
            kit = it
    if kit:
        send({"cmd": "click", "slot": kit["i"], "button": "swap", "hotbar": 3})
    time.sleep(3)
    send({"cmd": "close"})
    closed = wait_state(lambda s: s.get("window") == 0, 10)
    send({"cmd": "chat", "text": "ctrl-hello"})
    time.sleep(3)
    p.terminate()
    try:
        p.wait(timeout=5)
    except subprocess.TimeoutExpired:
        p.kill()
    seg = read(LOG)[base:]
    return {"state_cmd_player_inv": bool(s0 and s0.get("window") == 0 and s0.get("total") == 46),
            "menu_state_pushed": bool(menu and "Game Menu" in menu.get("title", "")),
            "slots_named_with_counts": bool(surv and lif and prac and lif.get("count", 0) >= 1),
            "lore_in_state": bool(lif and any("Hardcore" in l for l in lif.get("lore", []))),
            "left_click": len(re.findall(r"CMP-OK Cmp0 lifesteal", seg)) == 1 and len(re.findall(r"CMP-CLICK Cmp0 slot=%d .*type=LEFT" % (lif["i"] if lif else -1), seg)) == 1,
            "right_click": bool(prac) and len(re.findall(r"CMP-CLICK Cmp0 slot=%d .*type=RIGHT" % (prac["i"] if prac else -1), seg)) == 1,
            "shift_click": bool(surv) and len(re.findall(r"CMP-CLICK Cmp0 slot=%d .*type=SHIFT_LEFT" % (surv["i"] if surv else -1), seg)) == 1,
            "swap_click": bool(kit) and len(re.findall(r"CMP-CLICK Cmp0 slot=%d .*type=NUMBER_KEY hotbar=3" % (kit["i"] if kit else -1), seg)) == 1,
            "close_works": len(re.findall(r"CMP-CLOSED Cmp0", seg)) >= 1 and bool(closed and closed.get("window") == 0),
            "chat_sent": len(re.findall(r"<Cmp0> ctrl-hello", seg)) == 1}


for n, f in [("F11d-openMenuAndClick", a_all_in_one), ("F11d-select-useItem-waitWindow-guiClick-lore", b_steps),
             ("F11d-useItem-by-name-guiClick-by-lore", c_useitem_by_name_and_option_by_lore),
             ("F11d-negative-cases", d_negative), ("F11d-left-click-auto-aim", e_autoaim),
             ("F13-autoeat", f_autoeat), ("F14-control-channel-window-clicks", g_control_channel)]:
    scen(n, f)
print(json.dumps({"test": "summary", "rows": [{"row": n, "ok": o, "flaky_first_try_failed": f} for n, o, f in results]}), flush=True)
sys.exit(0 if all(o for _, o, _ in results) else 1)
