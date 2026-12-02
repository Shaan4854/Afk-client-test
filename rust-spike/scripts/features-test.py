#!/usr/bin/env python3
"""F4/F5/F7/F8 test: join command, scheduled online window, spam timer,
chat history. Own local Paper (DIR=/tmp/mc, fifo /tmp/mc/in.fifo).

Usage: features-test.py <azalea-spike binary>
Exits 1 on failure, one JSON verdict line per feature.
"""
import datetime
import json
import os
import subprocess
import sys
import time

BINARY = sys.argv[1]
FIFO = "/tmp/mc/in.fifo"
SERVER_LOG = "/tmp/mc/log.txt"
CHAT_DIR = "/tmp/chat-history"


def console(cmd):
    with open(FIFO, "w") as f:
        f.write(cmd + "\n")


def read(path):
    if not os.path.exists(path):
        return ""
    with open(path, errors="replace") as f:
        return f.read()


def run_client(env_extra, bots=1, prefix="rs", err_path="/tmp/fx-client.err"):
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


failures = []

# Phase A: F4 join command + F7 spam timer + F8 chat history (one client, ~35 s)
p = run_client({
    "JOIN_CMD": "/me used-a-join-command",
    "SPAM_MESSAGES": "spam-alpha|spam-beta",
    "SPAM_SECS": "3",
    "CHAT_LOG_DIR": CHAT_DIR,
})
time.sleep(15)
# a second bot says something so rs0's chat history has foreign lines
q = run_client({"JOIN_CMD": "hello-from-second-bot"}, prefix="fx", err_path="/tmp/fx-second.err")
time.sleep(20)
stop(q)
stop(p)
log = read(SERVER_LOG)
f4 = "used-a-join-command" in log
f7 = log.count("spam-alpha") >= 2 and log.count("spam-beta") >= 2
hist = read(os.path.join(CHAT_DIR, "rs0.log"))
f8 = "hello-from-second-bot" in hist and "spam-alpha" in hist
for name, ok, extra in [
    ("F4-join-command", f4, {}),
    ("F7-spam-timer", f7, {"alpha": log.count("spam-alpha"), "beta": log.count("spam-beta")}),
    ("F8-chat-history", f8, {"hist_lines": len(hist.splitlines())}),
]:
    print(json.dumps({"test": name, "ok": ok, **extra}))
    if not ok:
        failures.append(name)

# Phase B: F5 scheduled window. Minute-granularity windows can open up to
# 59 s early relative to the formatted start, so use wide margins:
# window opens 60-119 s out, closes 180-239 s out.
now = datetime.datetime.now()
start = now + datetime.timedelta(seconds=90)
end = now + datetime.timedelta(seconds=240)
window = f"{start:%H:%M}-{end:%H:%M}"
base_joins = read(SERVER_LOG).count("sch0 joined the game")
p = run_client({"SCHEDULE": window}, prefix="sch", err_path="/tmp/fx-sched.err")
time.sleep(30)
early = read(SERVER_LOG).count("sch0 joined the game") == base_joins  # not yet
time.sleep(120)  # ~150 s in: inside the window for sure
mid = read(SERVER_LOG).count("sch0 joined the game") == base_joins + 1
time.sleep(120)  # ~270 s in: window closed for sure
late = "sch0 left the game" in read(SERVER_LOG)
stop(p)
f5 = early and mid and late
print(json.dumps({"test": "F5-schedule", "window": window, "stayed_out_before": early,
                  "joined_in_window": mid, "left_at_close": late, "ok": f5}))
if not f5:
    failures.append("F5-schedule")

if failures:
    print("FAILED: " + ", ".join(failures), file=sys.stderr)
    sys.exit(1)
