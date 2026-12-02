#!/usr/bin/env python3
# Run N bots, wait for joins, idle, sample RSS + CPU of the bot process via /proc.
import subprocess, sys, time, os, re, json
BIN = sys.argv[1]; LOG = "/tmp/mc/log.txt"; TCK = os.sysconf("SC_CLK_TCK")
def joined():
    t = open(LOG, errors="ignore").read()
    return len(set(re.findall(r"(rs\d+) joined the game", t))), len(re.findall(r"<rs\d+> hello from rust bot", t))
def cpu(pid):
    f = open(f"/proc/{pid}/stat").read().rsplit(")", 1)[1].split()
    return (int(f[11]) + int(f[12])) / TCK
def rss(pid):
    for l in open(f"/proc/{pid}/status"):
        if l.startswith("VmRSS"): return int(l.split()[1]) / 1024
res = []
for n in [1, 5, 10, 20]:
    subprocess.run("pkill -f azalea-spike || true", shell=True); time.sleep(3)
    base = joined()
    p = subprocess.Popen([BIN, str(n)], stdout=subprocess.DEVNULL, stderr=open(f"/tmp/spike-{n}.err", "w"))
    t0 = time.time()
    while time.time() - t0 < 90:
        j, c = joined()
        if j >= n: break
        time.sleep(1)
    time.sleep(5)  # settle after chunk loading
    j, c = joined()
    c0, w0 = cpu(p.pid), time.time(); peak = 0; samples = []
    while time.time() - w0 < 20:
        time.sleep(2); samples.append(rss(p.pid))
    c1, w1 = cpu(p.pid), time.time()
    r = dict(bots=n, joined=j, chat_seen=c, rss_mb=round(samples[-1], 1), rss_per_bot_mb=round(samples[-1] / n, 1),
             cpu_pct_of_one_core=round(100 * (c1 - c0) / (w1 - w0), 1), cpu_pct_per_bot=round(100 * (c1 - c0) / (w1 - w0) / n, 2),
             startup_s=round(time.time() - t0 - 25, 1), alive=p.poll() is None)
    print(json.dumps(r), flush=True); res.append(r)
    p.kill()
json.dump(res, open("/tmp/results.json", "w"), indent=1)
