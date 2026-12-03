#!/usr/bin/env bash
# Own local Paper 1.21.4 with the Sonar anti-bot plugin, map CAPTCHA set to
# ALWAYS (max 20 s), for the B5 captcha-park test. Same setup as the Node
# track's scripts/ci/start-sonar-paper.sh. Own server in the runner only.
set -e
DIR=${DIR:-/tmp/mc-sonar}
V=${MC_VERSION:-1.21.4}
mkdir -p $DIR/plugins && cd $DIR
URL=$(curl -fsS "https://fill.papermc.io/v3/projects/paper/versions/$V/builds" | jq -r '[.[]|select(.channel=="STABLE")][0].downloads["server:default"].url')
curl -fsSL -o paper.jar "$URL"
curl -fsSL -o plugins/Sonar.jar "https://github.com/jonesdevelopment/sonar/releases/download/2.1.53/Sonar-Paper.jar"
echo "eula=true" > eula.txt
cat > server.properties <<P
online-mode=false
server-ip=${SERVER_IP:-127.0.0.1}
server-port=25565
spawn-protection=0
view-distance=4
simulation-distance=4
difficulty=easy
max-players=100
P
run() { rm -f in.fifo log.txt; mkfifo in.fifo; setsid nohup bash -c 'tail -f in.fifo | java -Xmx1G -jar paper.jar --nogui > log.txt 2>&1' >/dev/null 2>&1 & for i in $(seq 120); do grep -q "Done (" log.txt 2>/dev/null && return 0; sleep 2; done; tail -30 log.txt; return 1; }
run; echo stop > in.fifo; sleep 10; pkill -f paper.jar || true; sleep 2
CFG=plugins/Sonar/config.yml; test -f $CFG
DIR=$DIR SONAR_MODE=${SONAR_MODE:-captcha} python3 - <<'PY'
import re
import os
p=os.environ['DIR']+'/plugins/Sonar/config.yml'; s=open(p).read()
# other Sonar checks (collision, vehicle) off: this job is only about the map captcha
mode=os.environ.get('SONAR_MODE','captcha')
# captcha: only the map captcha. checks: only collision (gravity) + vehicle (boat), captcha off.
on,off=('ALWAYS','NEVER')
s=re.sub(r'(collision:\n(?:.*\n)*?\s+timing: )\w+', r'\1'+(on if mode=='checks' else off), s, count=1)
s=re.sub(r'(vehicle:\n(?:.*\n)*?\s+timing: )\w+', r'\1'+(on if mode=='checks' else off), s, count=1)
s=re.sub(r'(map-captcha:\n(?:.*\n)*?\s+timing: )\w+', r'\1'+(off if mode=='checks' else on), s, count=1)
s=re.sub(r'max-duration: \d+', 'max-duration: 20000', s, count=1)
s=re.sub(r'debug-xyz-positions: \w+','debug-xyz-positions: true',s)
# Known-answer mode (own CI server only): a one-letter alphabet makes every
# captcha answer "aaa" or "aaaa", so the E2E pass test can type it like a
# human. Longer window + more tries for slow emulators.
if os.environ.get('SONAR_ALPHABET'):
    s=re.sub(r'alphabet: .*', 'alphabet: '+os.environ['SONAR_ALPHABET'], s, count=1)
    assert os.environ['SONAR_ALPHABET'] in [l.split(': ',1)[1].strip() for l in s.splitlines() if l.strip().startswith('alphabet:')], 'alphabet key not found in Sonar config'
    s=re.sub(r'max-duration: \d+', 'max-duration: 90000', s, count=1)
    s=re.sub(r'max-tries: \d+', 'max-tries: 10', s, count=1)
    # Insurance for slow emulators: an idle client mid-captcha must not hit
    # Sonar's idle-packet cutoffs before the test types the answer.
    s=re.sub(r'read-timeout: \d+', 'read-timeout: 60000', s, count=1)
    s=re.sub(r'write-timeout: \d+', 'write-timeout: 60000', s, count=1)
open(p,'w').write(s)
PY
grep -n "timing:\|max-duration\|^  [a-z-]*:$" $CFG | head -40
run; echo "Paper $V + Sonar (captcha ALWAYS) is up"
