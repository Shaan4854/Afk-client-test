#!/usr/bin/env python3
# B4: anti-AFK movement. Start 1 bot with ANTIAFK=1 and a short interval, read
# its position from the Paper console (in.fifo) twice, require it to change.
# Own local server only.
import subprocess, sys, time, os, re, json

BIN = sys.argv[1]
LOG = "/tmp/mc/log.txt"
FIFO = "/tmp/mc/in.fifo"

def pos():
    with open(FIFO, "w") as f:
        f.write("data get entity rs0 Pos\n")
    time.sleep(2)
    t = open(LOG, errors="ignore").read()
    m = re.findall(r"rs0 has the following entity data: \[(-?[\d.]+)d?, (-?[\d.]+)d?, (-?[\d.]+)d?\]", t)
    return tuple(float(x) for x in m[-1]) if m else None

def fail(**kw):
    print(json.dumps(dict(test="B4", ok=False, **kw)), flush=True)
    sys.exit(1)

subprocess.run("pkill -x azalea-spike || true", shell=True)
time.sleep(2)
env = dict(os.environ, ANTIAFK="1", ANTIAFK_SECS="5")
p = subprocess.Popen([BIN, "1"], stdout=subprocess.DEVNULL,
                     stderr=open("/tmp/antiafk.err", "w"), env=env)
t0 = time.time()
while time.time() - t0 < 60 and "rs0 joined the game" not in open(LOG, errors="ignore").read():
    time.sleep(1)
time.sleep(3)
p1 = pos()
if p1 is None:
    p.kill()
    fail(why="could not read bot position from server console")
time.sleep(12)  # two anti-AFK cycles at ANTIAFK_SECS=5
p2 = pos()
p.kill()
if p2 is None:
    fail(why="second position read failed", pos1=p1)
moved = round(abs(p2[0] - p1[0]) + abs(p2[2] - p1[2]), 2)
ok = moved > 0.5
print(json.dumps(dict(test="B4", pos1=p1, pos2=p2, moved_blocks=moved, ok=ok)), flush=True)
sys.exit(0 if ok else 1)
