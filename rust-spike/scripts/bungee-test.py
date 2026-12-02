#!/usr/bin/env python3
# BungeeCord server-switch probe. Bot joins the proxy (lobby), runs /server two,
# must end up on backend "two" and stay connected. Own local servers only.
# Prints a JSON verdict plus the logs; exits 0 (probe) so the cause can be read.
import subprocess, sys, time, os, json
BIN = sys.argv[1]
B = "/tmp/bg"
ERR = "/tmp/bungee-client.err"
def rd(p):
    return open(p, errors="ignore").read() if os.path.exists(p) else ""
env = dict(os.environ, BOT_PREFIX="rs", JOIN_CMD="/server two", POS_LOG="1", RUST_LOG="warn,azalea_client=debug,azalea_protocol=debug")
p = subprocess.Popen([BIN, "1", "127.0.0.1:25577"], stdout=subprocess.DEVNULL, stderr=open(ERR, "w"), env=env)
time.sleep(40)
alive = p.poll() is None
if alive:
    p.kill()
time.sleep(1)
err, lobby, two, proxy = rd(ERR), rd(B+"/lobby/log.txt"), rd(B+"/two/log.txt"), rd(B+"/proxy/log.txt")
joined_lobby = "rs0 joined the game" in lobby
joined_two = "rs0 joined the game" in two
disc = [l for l in err.splitlines() if "disconnect" in l.lower()][-3:]
v = dict(test="bungee-switch", joined_lobby=joined_lobby, joined_two=joined_two, client_alive_at_end=alive,
         client_disconnect_lines=[l[:300] for l in disc], proxy_timeout=("read timed out" in proxy), verdict="PASS" if joined_two and alive and not disc and "read timed out" not in proxy else "FAIL")
print(json.dumps(v), flush=True)
print("--- proxy log tail ---"); print("\n".join(proxy.splitlines()[-25:]))
print("--- lobby tail ---"); print("\n".join(lobby.splitlines()[-8:]))
print("--- two tail ---"); print("\n".join(two.splitlines()[-8:]))
print("--- client stderr tail ---"); el=err.splitlines()
print("client stderr lines:", len(el))
print("\n".join(l[:240] for l in el[:6]))
dl=[l for l in el if not l.startswith(("pkt:","pos:","col:")) and any(k in l for k in ("onfig","ogin","inish","tart","isconnect","ERROR","WARN","panick","nstance","switch"))]
print("--- debug lines of interest (last 70) ---")
print("\n".join(l[:260] for l in dl[-70:]))
print("--- last 50 ---")
print("\n".join(l[:240] for l in el[-50:]))
sys.exit(0)
