#!/usr/bin/env python3
"""F2 + F3 test: webhook alerts (joined / disconnected) and stop conditions
(log out on player appearing, log out on health loss, no auto-reconnect).

Expects start-paper.sh to have already started Paper (DIR=/tmp/mc, console
fifo /tmp/mc/in.fifo, log /tmp/mc/log.txt). Runs three phases against the same
server. Usage: stop-webhook-test.py <azalea-spike binary>
Exits 1 on failure and prints one JSON verdict line per phase.
"""
import json
import os
import subprocess
import sys
import time

BINARY = sys.argv[1]
FIFO = "/tmp/mc/in.fifo"
SERVER_LOG = "/tmp/mc/log.txt"
WEBHOOK_PORT = 18090
WEBHOOK_LOG = "/tmp/webhook-received.log"


def console(cmd):
    with open(FIFO, "w") as f:
        f.write(cmd + "\n")


def run_client(env_extra, bots=1, prefix="rs", secs=12, err_path="/tmp/sw-client.err"):
    env = dict(os.environ, BOT_PREFIX=prefix, **env_extra)
    p = subprocess.Popen(
        [BINARY, str(bots), "127.0.0.1"], env=env,
        stdout=subprocess.DEVNULL, stderr=open(err_path, "w"))
    time.sleep(secs)
    return p


def stop(p):
    p.terminate()
    try:
        p.wait(timeout=5)
    except subprocess.TimeoutExpired:
        p.kill()


def read(path):
    if not os.path.exists(path):
        return ""
    with open(path, errors="replace") as f:
        return f.read()


def wait_for(path, needle, timeout=30):
    end = time.time() + timeout
    while time.time() < end:
        if needle in read(path):
            return True
        time.sleep(1)
    return False


failures = []


def join_count():
    return read(SERVER_LOG).count("rs0 joined the game")

receiver = subprocess.Popen(
    [sys.executable, os.path.join(os.path.dirname(__file__), "webhook-stub.py"),
     str(WEBHOOK_PORT), WEBHOOK_LOG],
    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)

# Phase A: webhook joined + kicked
log_mark = len(read(SERVER_LOG))
p = run_client({"WEBHOOK_URL": f"http://127.0.0.1:{WEBHOOK_PORT}"}, secs=12)
console("kick rs0 webhook-test")
kicked = wait_for(SERVER_LOG, "rs0 lost connection", 20)
stop(p)
time.sleep(3)  # let the 1/s rate limiter flush the disconnect alert
hooks = read(WEBHOOK_LOG)
a_ok = kicked and "joined: rs0" in hooks and "disconnected: rs0" in hooks
print(json.dumps({"test": "F2-webhook", "joined_alert": "joined: rs0" in hooks,
                  "kick_alert": "disconnected: rs0" in hooks, "ok": a_ok}))
if not a_ok:
    failures.append("F2-webhook")

# Phase B: STOP_ON_PLAYER - rs0 must log out when intruder0 appears, and stay out
baseline_b = join_count()
p = run_client({"STOP_ON_PLAYER": "1"}, secs=12, err_path="/tmp/sw-player.err")
intruder = run_client({}, bots=1, prefix="intruder", secs=8, err_path="/tmp/sw-intruder.err")
saw_leave = wait_for(SERVER_LOG, "rs0 left the game", 30)
time.sleep(6)
b_joins = join_count() - baseline_b
stop(p)
stop(intruder)
client_err = read("/tmp/sw-player.err")
b_ok = saw_leave and b_joins == 1 and "stop(player)" in client_err
print(json.dumps({"test": "F3-stop-on-player", "logged_out": saw_leave,
                  "no_rejoin": b_joins == 1, "stop_line": "stop(player)" in client_err,
                  "ok": b_ok}))
if not b_ok:
    failures.append("F3-stop-on-player")

# Phase C: STOP_ON_HIT - rs0 must log out after /damage, and stay out
baseline_c = join_count()
p = run_client({"STOP_ON_HIT": "1"}, secs=12, err_path="/tmp/sw-hit.err")
console("damage rs0 5")
saw_leave = wait_for(SERVER_LOG, "rs0 left the game", 30)
time.sleep(6)
c_joins = join_count() - baseline_c
stop(p)
client_err = read("/tmp/sw-hit.err")
c_ok = saw_leave and "stop(hit)" in client_err and c_joins == 1
print(json.dumps({"test": "F3-stop-on-hit", "logged_out": saw_leave,
                  "stop_line": "stop(hit)" in client_err,
                  "no_rejoin": c_joins == 1, "ok": c_ok}))
if not c_ok:
    failures.append("F3-stop-on-hit")

receiver.terminate()
if failures:
    print("FAILED: " + ", ".join(failures), file=sys.stderr)
    sys.exit(1)
