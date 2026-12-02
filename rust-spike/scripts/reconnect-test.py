#!/usr/bin/env python3
# B3: auto-reconnect. Start N bots (RECONNECT=1), hard-kill Paper, restart it,
# measure how long until all N bots have rejoined. Pass: all rejoined <= 60 s
# after the server is back up. Own local server only.
import subprocess, sys, time, os, re, json

BIN = sys.argv[1]
N = int(sys.argv[2]) if len(sys.argv) > 2 else 3
LOG = "/tmp/mc/log.txt"

def joins():
    if not os.path.exists(LOG):
        return 0
    return len(re.findall(r"rs\d+ joined the game", open(LOG, errors="ignore").read()))

def fail(**kw):
    print(json.dumps(dict(test="B3", ok=False, **kw)), flush=True)
    sys.exit(1)

subprocess.run("pkill -x azalea-spike || true", shell=True)
time.sleep(2)
base = joins()
env = dict(os.environ, RECONNECT="1")
p = subprocess.Popen([BIN, str(N)], stdout=subprocess.DEVNULL,
                     stderr=open("/tmp/reconnect.err", "w"), env=env)
t0 = time.time()
while time.time() - t0 < 90 and joins() - base < N:
    time.sleep(1)
if joins() - base < N:
    p.kill()
    fail(why="initial join timeout", joined=joins() - base)

subprocess.run("pkill -f paper.jar || true", shell=True)
time.sleep(5)
t_kill = time.time()
subprocess.run("rm -f /tmp/mc/log.txt", shell=True)
r = subprocess.run("bash rust-spike/scripts/start-paper.sh", shell=True)
if r.returncode != 0:
    p.kill()
    fail(why="paper did not restart")
t_up = time.time()
while time.time() - t_up < 120 and joins() < N:
    time.sleep(1)
rejoined = joins()
dt = time.time() - t_up
p.kill()
ok = rejoined >= N and dt <= 60
print(json.dumps(dict(test="B3", bots=N, rejoined=rejoined,
                      server_restart_s=round(t_up - t_kill, 1),
                      rejoin_s_after_server_up=round(dt, 1), ok=ok)), flush=True)
sys.exit(0 if ok else 1)
