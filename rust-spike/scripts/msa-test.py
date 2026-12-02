#!/usr/bin/env python3
"""MSA device-code login, CI-testable part only. With MSA_EMAIL set and an empty
cache the client must print the Microsoft link and a user code on stdout, then
wait. We assert the printed format and stop. No account is used or created: the
code is never entered, so no login happens. Usage: msa-test.py <binary>"""
import json, os, re, subprocess, sys, time, tempfile

BINARY = sys.argv[1]
home = tempfile.mkdtemp(prefix="msahome")
env = dict(os.environ, HOME=home, MSA_EMAIL="ci-nobody@example.invalid")
p = subprocess.Popen([BINARY, "1", "127.0.0.1"], env=env, text=True,
                     stdout=subprocess.PIPE, stderr=subprocess.PIPE)
out = ""
os.set_blocking(p.stdout.fileno(), False)
end = time.time() + 60
found = None
while time.time() < end and not found:
    try:
        chunk = p.stdout.read()
    except Exception:
        chunk = None
    if chunk:
        out += chunk
    plain = re.sub(r"\x1b\[[0-9;]*m", "", out)
    found = re.search(r"Go to (\S*microsoft\.com/link\S*) and enter the code ([A-Z0-9]{8,10}) for (\S+)", plain)
    time.sleep(0.5)
alive = p.poll() is None
p.kill()
err = p.stderr.read() if p.stderr else ""
ok = bool(found) and alive and "ci-nobody@example.invalid" in (found.group(3) if found else "")
res = {"test": "MSA-device-code-prompt", "printed_link_and_code": bool(found),
       "uri": found.group(1) if found else None,
       "code_len": len(found.group(2)) if found else None,
       "still_waiting_for_user": alive, "ok": ok}
print(json.dumps(res))
if not ok:
    print("stdout was:", re.sub(r"\x1b\[[0-9;]*m", "", out)[:500], file=sys.stderr)
    print("stderr was:", err[:500], file=sys.stderr)
    sys.exit(1)
