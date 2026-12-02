#!/usr/bin/env python3
# B5: captcha / verification park. Paper + Sonar (map captcha ALWAYS, 20 s max
# duration). The bot must detect the verification, park (stay silent, never
# answer), not crash, and not reconnect after the captcha kick. Own local
# server only. Sonar denylists the IP after a failed verification, so this
# test runs once per fresh server.
import subprocess, sys, time, os, re, json

BIN = sys.argv[1]
LOG = "/tmp/mc-sonar/log.txt"
ERR = "/tmp/captcha-park.err"

def fail(**kw):
    print(json.dumps(dict(test="B5", ok=False, **kw)), flush=True)
    sys.exit(1)

subprocess.run("pkill -x azalea-spike || true", shell=True)
time.sleep(2)
env = dict(os.environ, CAPTCHA_PARK="1")
p = subprocess.Popen([BIN, "1"], stdout=subprocess.DEVNULL,
                     stderr=open(ERR, "w"), env=env)
# Sonar holds the bot in verification for ~20 s, then kicks. Give it room.
time.sleep(45)
try:
    alive = p.poll() is None
    if alive:
        p.kill()
        time.sleep(1)
    err = open(ERR, errors="ignore").read()
    log = open(LOG, errors="ignore").read() if os.path.exists(LOG) else ""
    joined = "rs0 joined the game" in log
    parked = "[Human] Parked" in err
    crashed = "panicked" in err
    # after the captcha kick the swarm ends and the process exits on its own
    exited_after_kick = not alive
    ok = (not joined) and parked and not crashed
    print(json.dumps(dict(test="B5", joined_server=joined, park_detected=parked,
                          crashed=crashed, exited_after_kick=exited_after_kick,
                          ok=ok)), flush=True)
    if not ok:
        sys.stdout.write(err[-2000:] + "\n")
    sys.exit(0 if ok else 1)
except Exception as e:
    fail(why=str(e))
