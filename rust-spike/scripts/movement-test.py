#!/usr/bin/env python3
"""F9/F10 test: autoclicker kills a live mob; goto pathfinding reaches a
target offset. Own local Paper (DIR=/tmp/mc, fifo /tmp/mc/in.fifo).

Usage: movement-test.py <azalea-spike binary>
Exits 1 on failure, one JSON verdict line per feature.
"""
import json
import os
import re
import subprocess
import sys
import time

BINARY = sys.argv[1]
FIFO = "/tmp/mc/in.fifo"
SERVER_LOG = "/tmp/mc/log.txt"


def console(cmd):
    with open(FIFO, "w") as f:
        f.write(cmd + "\n")


def read(path):
    if not os.path.exists(path):
        return ""
    with open(path, errors="replace") as f:
        return f.read()


def run_client(env_extra, bots=1, prefix="rs", err_path="/tmp/mv-client.err"):
    env = dict(os.environ, BOT_PREFIX=prefix, **env_extra)
    return subprocess.Popen(
        [BINARY, str(bots), "127.0.0.1"], env=env,
        stdout=subprocess.DEVNULL, stderr=open(err_path, "w"))


def stop(p):
    p.terminate()
    try:
        p.wait(timeout=5)
    except subprocess.TimeoutExpired:
        p.kill()


def last_pos(name):
    """Latest `data get entity <name> Pos` answer from the server log."""
    hits = re.findall(
        re.escape(name) + r" has the following entity data: \[(-?[\d.]+)d?, (-?[\d.]+)d?, (-?[\d.]+)d?\]",
        read(SERVER_LOG))
    return tuple(float(x) for x in hits[-1]) if hits else None


failures = []

# Phase A: F10 goto pathfinding - sample Pos over time; displacement must be
# ~(8,0,8) and the bot must come to rest (pathfinder finished).
p = run_client({"GOTO_REL": "8,0,8"})
samples = []
for _ in range(10):
    time.sleep(3)
    console("data get entity rs0 Pos")
    time.sleep(1)
    pos = last_pos("rs0")
    if pos:
        samples.append(pos)
stop(p)
f10 = False
dist = None
rest = None
if len(samples) >= 3:
    m = re.search(r"goto: from .*? to Vec3 \{ x: (-?[\d.]+), y: (-?[\d.]+), z: (-?[\d.]+) \}",
                  read("/tmp/mv-client.err"))
    end = samples[-1]
    if m:
        tgt = tuple(float(x) for x in m.groups())
        # horizontal distance to the logged target (y depends on terrain)
        dist = ((end[0] - tgt[0]) ** 2 + (end[2] - tgt[2]) ** 2) ** 0.5
        rest = sum((b - a) ** 2 for a, b in zip(samples[-2], samples[-1])) ** 0.5
        near = [((p[0] - tgt[0]) ** 2 + (p[2] - tgt[2]) ** 2) ** 0.5 for p in samples[-3:]]
        # arrived and stayed near the target (small drift from knockback/jitter is fine)
        f10 = dist < 6.0 and all(n < 6.0 for n in near) and rest < 2.0
print(json.dumps({"test": "F10-goto", "samples": len(samples),
                  "displacement_error": dist, "final_movement": rest, "ok": f10}))
if not f10:
    failures.append("F10-goto")

# Phase B: F9 autoclicker - a NoAI zombie next to the bot must die.
console("kill @e[type=zombie]")
time.sleep(1)
p = run_client({"AUTOCLICK_CPS": "5"})
time.sleep(10)
console("execute at rs0 run summon zombie ~1 ~ ~ {NoAI:1b,Tags:[rs9]}")
deadline = time.time() + 45
f9 = False
while time.time() < deadline:
    console("data get entity @e[type=zombie,tag=rs9,limit=1] Health")
    time.sleep(4)
    tail = read(SERVER_LOG)[-3000:]
    if "No entity was found" in tail:
        f9 = True
        break
stop(p)
console("kill @e[type=zombie]")
print(json.dumps({"test": "F9-autoclicker", "zombie_killed": f9, "ok": f9}))
if not f9:
    failures.append("F9-autoclicker")

# Phase C: F6 inventory - equip hotbar slot, drop a stack, take a chest.
console("clear rs0")
p = run_client({"INV_EQUIP": "3", "INV_DROP_SLOT": "36", "CHEST_TAKE": "1", "INV_DELAY": "14"}, err_path="/tmp/mv-inv.err")
time.sleep(6)
console("item replace entity rs0 hotbar.0 with diamond 5")
console("execute at rs0 run setblock ~1 ~ ~ chest")
time.sleep(1)
console("execute at rs0 run item replace block ~1 ~ ~ container.0 with emerald 7")
inv_log = []
for _ in range(40):
    time.sleep(1)
    console("data get entity rs0 SelectedItemSlot")
    console("data get entity rs0 Inventory")
    time.sleep(0.4)
stop(p)
txt = read(SERVER_LOG)
slot_vals = re.findall(r"rs0 has the following entity data: (\d+)\s*$", txt, re.M)
inv_lines = [l for l in txt.splitlines() if "rs0 has the following entity data: [" in l and "id:" in l]
saw_diamond = any("minecraft:diamond" in l for l in inv_lines)
diamond_gone_after = False
seen = False
for l in inv_lines:
    if "minecraft:diamond" in l:
        seen = True
    elif seen:
        diamond_gone_after = True
got_emerald = any("minecraft:emerald" in l for l in inv_lines)
equipped = bool(slot_vals) and slot_vals[-1] == "3"
f6 = {"equip": equipped, "drop": saw_diamond and diamond_gone_after, "chest": got_emerald}
print(json.dumps({"test": "F6-inventory", "slot_samples": len(slot_vals), "inv_samples": len(inv_lines),
                  **f6, "ok": all(f6.values())}))
if not all(f6.values()):
    failures.append("F6-inventory")

# Phase D: F11 macros - chat steps, wait, repeat, equip run in order.
import json as _json
_json.dump([{"chat": "macro-one"}, {"wait_ms": 500},
            {"repeat": 3, "steps": [{"chat": "macro-rep"}, {"wait_ms": 300}]},
            {"equip": 5}, {"chat": "macro-end"}], open("/tmp/macro.json", "w"))
p = run_client({"MACRO_FILE": "/tmp/macro.json"}, err_path="/tmp/mv-macro.err")
time.sleep(14)
console("data get entity rs0 SelectedItemSlot")
time.sleep(2)
stop(p)
txt = read(SERVER_LOG)
chat = [m for m in re.findall(r"<rs0> (macro-[a-z]+)", txt)]
slot_vals = re.findall(r"rs0 has the following entity data: (\d+)\s*$", txt, re.M)
order_ok = chat[-5:] == ["macro-one", "macro-rep", "macro-rep", "macro-rep", "macro-end"]
f11 = order_ok and bool(slot_vals) and slot_vals[-1] == "5"
print(_json.dumps({"test": "F11-macros", "chat_seen": chat[-5:], "slot": slot_vals[-1:] , "ok": f11}))
if not f11:
    failures.append("F11-macros")

# Phase E: F6 2x2 craft - oak logs in hotbar.0 become planks via the crafting grid.
console("clear rs0")
p = run_client({"INV_CRAFT": "1", "INV_DELAY": "12"}, err_path="/tmp/mv-craft.err")
time.sleep(6)
console("item replace entity rs0 hotbar.0 with oak_log 4")
for _ in range(30):
    time.sleep(1)
    console("data get entity rs0 Inventory")
    time.sleep(0.4)
stop(p)
inv_lines = [l for l in read(SERVER_LOG).splitlines() if "rs0 has the following entity data: [" in l and "id:" in l]
planks = any("minecraft:oak_planks" in l for l in inv_lines)
print(json.dumps({"test": "F6-craft", "inv_samples": len(inv_lines), "planks": planks, "ok": planks}))
if not planks:
    failures.append("F6-craft")

# Phase F: F6 villager trading - 1 emerald buys 3 bread from a NoAI villager.
console("clear rs0")
p = run_client({"VILLAGER_TRADE": "0", "INV_DELAY": "12"}, err_path="/tmp/mv-trade.err")
time.sleep(6)
console("execute at rs0 run summon villager ~1 ~ ~ {NoAI:1b,Offers:{Recipes:[{buy:{id:\"minecraft:emerald\",count:1},sell:{id:\"minecraft:bread\",count:3},maxUses:9999}]}}")
console("item replace entity rs0 hotbar.0 with emerald 5")
for _ in range(30):
    time.sleep(1)
    console("data get entity rs0 Inventory")
    time.sleep(0.4)
stop(p)
inv_lines = [l for l in read(SERVER_LOG).splitlines() if "rs0 has the following entity data: [" in l and "id:" in l]
bread = any("minecraft:bread" in l for l in inv_lines)
print(json.dumps({"test": "F6-trading", "inv_samples": len(inv_lines), "bread": bread, "ok": bread}))
if not bread:
    failures.append("F6-trading")

# Phase G: F11b trigger macros - join, timer, chat, death triggers; set/templating, if, runMacro, repeat.
console("gamemode survival rs0")
macros = [
    {"name": "join-m", "trigger": {"type": "join"}, "steps": [
        {"type": "set", "var": "who", "value": "alice"},
        {"type": "chat", "text": "tm-join-{{who}}"},
        {"type": "runMacro", "name": "sub"},
        {"type": "if", "cond": {"type": "var_equals", "var": "who", "value": "alice"},
         "then": [{"type": "chat", "text": "tm-then"}], "else": [{"type": "chat", "text": "tm-else"}]},
        {"type": "if", "cond": {"type": "health_below", "n": 5},
         "then": [{"type": "chat", "text": "tm-lowhp"}], "else": [{"type": "chat", "text": "tm-okhp"}]},
        {"type": "repeat", "times": 2, "steps": [{"type": "chat", "text": "tm-rep"}, {"type": "wait", "sec": 0.3}]}]},
    {"name": "sub", "trigger": {"type": "manual"}, "steps": [{"type": "chat", "text": "tm-sub-{{who}}"}]},
    {"name": "timer-m", "trigger": {"type": "timer", "everySec": 5}, "steps": [{"type": "chat", "text": "tm-timer"}]},
    {"name": "chat-m", "trigger": {"type": "chat", "match": "pingtest"}, "steps": [{"type": "chat", "text": "tm-pong"}]},
    {"name": "death-m", "trigger": {"type": "death"}, "steps": [{"type": "wait", "sec": 3}, {"type": "chat", "text": "tm-death"}]},
]
json.dump(macros, open("/tmp/macros.json", "w"))
off = len(read(SERVER_LOG))
p = run_client({"MACROS_FILE": "/tmp/macros.json"}, err_path="/tmp/mv-tmacro.err")
time.sleep(10)
console("say pingtest")
time.sleep(4)
console("kill rs0")
time.sleep(9)
stop(p)
txt = read(SERVER_LOG)[off:]
err = read("/tmp/mv-tmacro.err")
seen = re.findall(r"<rs0> (tm-[a-z-]+)", txt)
g = {
    "join": "tm-join-alice" in seen,
    "templating_runMacro": "tm-sub-alice" in seen,
    "if_var": "tm-then" in seen and "tm-else" not in seen,
    "if_health": "tm-okhp" in seen and "tm-lowhp" not in seen,
    "repeat": seen.count("tm-rep") == 2,
    "timer": seen.count("tm-timer") >= 2,
    "chat_trigger": "tm-pong" in seen,
    "death_trigger": "tmacro: death-m started" in err,
}
print(json.dumps({"test": "F11b-trigger-macros", "chat_seen": seen, "death_reply_chat_seen": "tm-death" in seen, **g, "ok": all(g.values())}))
if not all(g.values()):
    failures.append("F11b-trigger-macros")
    print(err[-1500:], file=sys.stderr)

if failures:
    print("FAILED: " + ", ".join(failures), file=sys.stderr)
    sys.exit(1)
