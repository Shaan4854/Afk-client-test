#!/usr/bin/env python3
# Sonar gravity (collision) + vehicle (boat) checks, map captcha OFF. Own local
# Paper + Sonar only. Question: does the Rust bot pass them and reach the real
# server? A probe: prints the verdict and exits 0 either way (the verdict is the
# answer, not a CI gate). Sonar blacklists an IP after failures, so one run per server.
import subprocess, sys, time, os, json

BIN = sys.argv[1]
LOG = "/tmp/mc-sonar/log.txt"
ERR = "/tmp/sonar-checks.err"
subprocess.run("pkill -x azalea-spike || true", shell=True)
time.sleep(2)
def run(secs, errpath, tag):
    q = subprocess.Popen([BIN, "1"], stdout=subprocess.DEVNULL, stderr=open(errpath, "w"), env=dict(os.environ, POS_LOG="1"))
    time.sleep(secs)
    a = q.poll() is None
    if a:
        q.kill()
    time.sleep(1)
    return a
alive = run(25, ERR, "first")
log0 = open(LOG, errors="ignore").read() if os.path.exists(LOG) else ""
verified = "has been verified successfully" in log0
if verified:
    # Sonar kicks a freshly verified player once ("reconnect"), like for any client. Join again.
    subprocess.run("pkill -x azalea-spike || true", shell=True)
    time.sleep(2)
    alive = run(25, ERR + ".2", "second")
err = open(ERR, errors="ignore").read()
log = open(LOG, errors="ignore").read() if os.path.exists(LOG) else ""
joined = "rs0 joined the game" in log
chatted = "<rs0> hello from rust bot" in log
kicked = [l for l in log.splitlines() if "rs0" in l and ("lost connection" in l or "Disconnect" in l or "Sonar" in l)][-6:]
print(json.dumps(dict(test="sonar-gravity-vehicle", joined_real_server=joined, chatted=chatted,
                      still_connected=alive, verified_by_sonar=verified, panicked="panicked" in err,
                      verdict="PASS" if joined and chatted else "FAIL", sonar_lines=kicked)), flush=True)
import re
pos=[l for l in err.splitlines() if l.startswith("pos:")]
print("client pos samples:", len(pos), "first:", pos[:6], "last:", pos[-3:])
pk=[l for l in err.splitlines() if l.startswith("pkt:")]
print("PKTS", len(pk)); print("\n".join(l[:4100] for l in pk if "SectionBlocksUpdate" in l)); print("\n".join(l[:200] for l in pk if "LevelChunk" not in l and "SectionBlocks" not in l))
el=[l for l in err.splitlines() if not l.startswith(("pos:","col:","pkt:"))]
print("OTHER ERR LINES:", len(el)); print("\n".join(l[:240] for l in el[-25:]))
col=[l for l in err.splitlines() if l.startswith("col:")]
print("COLS", len(col)); print("\n".join(col[:12]))
print("sonar xyz debug lines:", [l[-120:] for l in log.splitlines() if "rs0" in l][:12])
sys.exit(0)
