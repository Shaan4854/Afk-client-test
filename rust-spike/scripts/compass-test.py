#!/usr/bin/env python3
"""F11d test: simple menu macros against a fake lifesteal-server compass (test-only AfkTestKit plugin,
bots named Cmp*: hotbar 0 = cobblestone selected, hotbar 4 = "Server Compass"; right-clicking the
compass opens "Game Menu" with Survival / Lifesteal / Practice / two "Kit" items differing by lore).
Steps under test: select, useItem, waitWindow, guiClick (name, lore), openMenuAndClick, click left auto-aim.
Own local Paper only. Usage: compass-test.py <azalea-spike binary>. One JSON line per scenario, first try always printed."""
import json, os, re, subprocess, sys, time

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
        extra()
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
    console("kill @e[type=slime]")
    console("kill @e[type=!player]")

    def spawn():
        time.sleep(9)
        # behind the bot (default yaw faces +z); the macro never looks
        console("execute at Cmp0 run summon zombie ~ ~ ~-2.5 {NoAI:1b,Silent:1b,PersistenceRequired:1b,Tags:[\"cz\"]}")
        time.sleep(1)
        console("data get entity @e[tag=cz,limit=1] Health")
    base, err = run_macro([{"type": "wait", "sec": 12},
                           {"type": "click", "button": "left"},
                           {"type": "wait", "sec": 1},
                           {"type": "click", "button": "left"}], "e", wait=22, extra=spawn)
    console("data get entity @e[tag=cz,limit=1] Health")
    time.sleep(2)
    hs = re.findall(r"entity data: (\d+\.?\d*)f", read(LOG)[base:])
    return {"auto_aimed": "auto-aim" in err, "health_before_after": [float(x) for x in hs[:1]] + [float(x) for x in hs[-1:]],
            "zombie_damaged": len(hs) >= 2 and float(hs[-1]) < float(hs[0])}


def f_autoeat():
    def drain():
        time.sleep(7)
        console("item replace entity rs0 hotbar.2 with bread 5")
        console("effect give rs0 minecraft:hunger 20 255 true")
    base, err = run_macro([{"type": "wait", "sec": 1}], "f", prefix="rs", wait=26, extra=drain, env_extra={"AUTOEAT": "1"})
    console("clear rs0 minecraft:bread 0")
    time.sleep(2)
    m = re.findall(r"(\d+) matching item", read(LOG)[base:])
    left = int(m[-1]) if m else None
    return {"autoeat_logged": "autoeat: eating bread" in err, "bread_left": left if left is not None else -1,
            "bread_consumed": left is not None and left < 5}


for n, f in [("F11d-openMenuAndClick", a_all_in_one), ("F11d-select-useItem-waitWindow-guiClick-lore", b_steps),
             ("F11d-useItem-by-name-guiClick-by-lore", c_useitem_by_name_and_option_by_lore),
             ("F11d-negative-cases", d_negative), ("F11d-left-click-auto-aim", e_autoaim),
             ("F13-autoeat", f_autoeat)]:
    scen(n, f)
print(json.dumps({"test": "summary", "rows": [{"row": n, "ok": o, "flaky_first_try_failed": f} for n, o, f in results]}), flush=True)
sys.exit(0 if all(o for _, o, _ in results) else 1)
