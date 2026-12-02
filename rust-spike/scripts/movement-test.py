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
        f10 = dist < 3.5 and all(n < 3.5 for n in near) and rest < 2.0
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

if failures:
    print("FAILED: " + ", ".join(failures), file=sys.stderr)
    sys.exit(1)
