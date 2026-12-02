#!/usr/bin/env python3
"""F12 auto GUI join: the test-only AfkTestKit plugin opens a 'Server Selector'
chest menu ~1.5 s after a bot named Menu* joins. The bot must click
'Survival' (slot 13) by name and by slot; a missing name must click nothing.
Own local Paper only. Usage: gui-test.py <azalea-spike binary>"""
import json, os, re, subprocess, sys, time

BINARY = sys.argv[1]
LOG = "/tmp/mc/log.txt"


def log():
    return open(LOG, errors="replace").read() if os.path.exists(LOG) else ""


def run(steps, tag):
    env = dict(os.environ, BOT_PREFIX="Menu", GUI_STEPS=steps)
    err = f"/tmp/gui-{tag}.err"
    p = subprocess.Popen([BINARY, "1", "127.0.0.1"], env=env,
                         stdout=subprocess.DEVNULL, stderr=open(err, "w"))
    time.sleep(16)
    p.terminate()
    try:
        p.wait(timeout=5)
    except subprocess.TimeoutExpired:
        p.kill()
    time.sleep(2)
    return open(err, errors="replace").read()


def count(pat):
    return len(re.findall(pat, log()))


failures = []
ok0 = count(r"MENU-OK Menu0")
e1 = run("name:Survival", "name")
ok_name = count(r"MENU-OK Menu0") == ok0 + 1 and "gui: clicked slot 13" in e1
ok1 = count(r"MENU-OK Menu0")
e2 = run("slot:13", "slot")
ok_slot = count(r"MENU-OK Menu0") == ok1 + 1 and "gui: clicked slot 13" in e2
before = count(r"MENU-CLICK Menu0")
e3 = run("name:Nonexistent", "none")
ok_missing = count(r"MENU-CLICK Menu0") == before and "not found" in e3 and count(r"MENU-OPENED Menu0") == 3
res = {"by_name": ok_name, "by_slot": ok_slot, "missing_item_clicks_nothing": ok_missing}
print(json.dumps({"test": "F12-gui-join", **res, "ok": all(res.values())}))
if not all(res.values()):
    print("FAILED: F12-gui-join", file=sys.stderr)
    sys.exit(1)
