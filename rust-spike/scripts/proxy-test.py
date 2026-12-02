#!/usr/bin/env python3
"""F1 proxy parity test: bots must join the local Paper through the SOCKS5
stub, and the stub's log proves the traffic flowed through it.

Expects start-paper.sh to have already started the server (DIR=/tmp/mc).
Starts socks5-stub.py itself. Usage: proxy-test.py <azalea-spike binary>
Exits 1 on failure and prints one JSON verdict line.
"""
import json
import os
import subprocess
import sys
import time

BINARY = sys.argv[1]
PROXY_PORT = 11080
PROXY_LOG = "/tmp/socks5-connects.log"
SERVER_LOG = "/tmp/mc/log.txt"
BOTS = ["rs0", "rs1"]

for path in (PROXY_LOG,):
    if os.path.exists(path):
        os.remove(path)

stub = subprocess.Popen(
    [sys.executable, os.path.join(os.path.dirname(__file__), "socks5-stub.py"),
     str(PROXY_PORT), PROXY_LOG],
    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
)
time.sleep(1)

env = dict(os.environ, PROXY=f"127.0.0.1:{PROXY_PORT}")
client = subprocess.Popen(
    [BINARY, str(len(BOTS)), "127.0.0.1"],
    env=env, stdout=subprocess.DEVNULL, stderr=open("/tmp/proxy-client.err", "w"),
)
time.sleep(25)
client.terminate()
stub.terminate()
time.sleep(1)

connects = []
if os.path.exists(PROXY_LOG):
    with open(PROXY_LOG) as f:
        connects = [l.strip() for l in f if l.startswith("CONNECT")]

server_text = ""
if os.path.exists(SERVER_LOG):
    with open(SERVER_LOG, errors="replace") as f:
        server_text = f.read()

proxy_hits = sum(1 for l in connects if l.endswith(":25565"))
joined = [b for b in BOTS if f"{b} joined the game" in server_text]

ok = proxy_hits >= len(BOTS) and len(joined) == len(BOTS)
print(json.dumps({
    "test": "F1-proxy",
    "proxy_connects_to_25565": proxy_hits,
    "bots_joined": joined,
    "ok": ok,
}))
if not ok:
    print("proxy test FAILED", file=sys.stderr)
    sys.exit(1)
