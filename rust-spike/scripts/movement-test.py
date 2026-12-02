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


LOGPOS = 0


def wait_join(name="rs0", timeout=60):
    """Block until the server logged '<name> joined the game' after the last run_client
    (a loaded CI runner can take much longer than a fixed sleep)."""
    t0 = time.time()
    while time.time() - t0 < timeout:
        if re.search(re.escape(name) + r" joined the game", read(SERVER_LOG)[LOGPOS:]):
            return True
        time.sleep(0.5)
    return False


def run_client(env_extra, bots=1, prefix="rs", err_path="/tmp/mv-client.err"):
    global LOGPOS
    LOGPOS = len(read(SERVER_LOG))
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

# Deterministic arena: flat worlds have slime chunks and a single /kill splits
# big slimes into smaller ones, leaving a fresh swarm that shoves the bot around
# (F10-goto drift, F6 craft/trade misses). Disable spawning and converge kills.
console("gamerule doMobSpawning false")
console("gamerule doDaylightCycle false")
console("time set midnight")
for _ in range(10):
    _b = len(read(SERVER_LOG))
    console("kill @e[type=slime]")
    time.sleep(0.7)
    if "No entity was found" in read(SERVER_LOG)[_b:]:
        break

# Phases live in movement-phases.py (split at "# Phase X"). Each phase gets one
# retry; the first-try result stays in the output and is listed as flaky.
import os as _os
_src = open(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "movement-phases.py")).read()
_parts = re.split(r"(?m)^(?=# Phase )", _src)
flaky = []
for _part in _parts:
    if not _part.strip():
        continue
    _name = _part.split(":")[0].replace("# Phase ", "").strip() + " " + _part.split(":")[1].split("-")[0].strip() if ":" in _part else "?"
    _n = len(failures)
    exec(compile(_part, "movement-phases.py", "exec"), globals())
    if len(failures) > _n:
        first = failures[_n:]
        del failures[_n:]
        print(json.dumps({"retry_after_first_try_failure": first}), flush=True)
        time.sleep(3)
        exec(compile(_part, "movement-phases.py", "exec"), globals())
        flaky += first
        if len(failures) > _n:
            print(json.dumps({"retry_result": "still failing", "rows": failures[_n:]}), flush=True)
        else:
            print(json.dumps({"retry_result": "passed on retry (flaky in CI)", "rows": first}), flush=True)
print(json.dumps({"test": "summary", "first_try_failed": flaky, "still_failed": failures}))
if failures:
    print("FAILED: " + ", ".join(failures), file=sys.stderr)
    sys.exit(1)
