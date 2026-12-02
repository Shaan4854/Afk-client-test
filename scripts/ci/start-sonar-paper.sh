#!/usr/bin/env bash
# Plain offline Paper (own server in the runner) with the Sonar anti-bot plugin and its map CAPTCHA set to ALWAYS (max 20 s), for the captcha-park test.
set -e
DIR=${DIR:-/tmp/mc}
V=${MC_VERSION:-1.21.4}
mkdir -p $DIR/plugins && cd $DIR
URL=$(curl -fsS "https://fill.papermc.io/v3/projects/paper/versions/$V/builds" | jq -r '[.[]|select(.channel=="STABLE")][0].downloads["server:default"].url')
curl -fsSL -o paper.jar "$URL"
curl -fsSL -o plugins/Sonar.jar "https://github.com/jonesdevelopment/sonar/releases/download/2.1.53/Sonar-Paper.jar"
echo "eula=true" > eula.txt
printf 'online-mode=false\nserver-ip=127.0.0.1\nserver-port=25565\nview-distance=4\nsimulation-distance=4\n' > server.properties
run() { rm -f in.fifo log.txt; mkfifo in.fifo; setsid nohup bash -c 'tail -f in.fifo | java -Xmx1G -jar paper.jar --nogui > log.txt 2>&1' >/dev/null 2>&1 & for i in $(seq 120); do grep -q "Done (" log.txt 2>/dev/null && return 0; sleep 2; done; tail -30 log.txt; return 1; }
run; echo stop > in.fifo; sleep 10; pkill -f paper.jar || true; sleep 2
CFG=plugins/Sonar/config.yml; test -f $CFG
DIR=$DIR SONAR_MODE=${SONAR_MODE:-captcha} python3 - <<'PY'
import re
import os
p=os.environ['DIR']+'/plugins/Sonar/config.yml'; s=open(p).read()
# other Sonar checks (collision, vehicle) off, as on the local test server: this job is only about the map captcha
mode=os.environ.get('SONAR_MODE','captcha')
# captcha (default): only the map captcha is on. checks: only collision (gravity) + vehicle (boat) are on, captcha off.
on,off=('ALWAYS','NEVER')
s=re.sub(r'(collision:\n(?:.*\n)*?\s+timing: )\w+', r'\1'+(on if mode=='checks' else off), s, count=1)
s=re.sub(r'(vehicle:\n(?:.*\n)*?\s+timing: )\w+', r'\1'+(on if mode=='checks' else off), s, count=1)
s=re.sub(r'(map-captcha:\n(?:.*\n)*?\s+timing: )\w+', r'\1'+(off if mode=='checks' else on), s, count=1)
s=re.sub(r'max-duration: \d+', 'max-duration: 20000', s, count=1)
open(p,'w').write(s)
PY
grep -n "timing:\|max-duration" $CFG | head -30
run; echo "Paper $V + Sonar (captcha ALWAYS) is up"
