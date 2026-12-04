#!/usr/bin/env bash
# One anti-bot plugin scenario on our OWN local stack (Paper backend 25565 + Velocity 25577, offline, no forwarding), then the bot test.
# Usage: scenario.sh <name>. Env: J21 / J25 = java binaries. Output: /tmp/pm-out (logs, plugin configs). Free/open plugins only.
set -u
trap 'cp /tmp/stack/vel/log.txt $OUT/$SC-velocity.log 2>/dev/null; cp /tmp/stack/paper/log.txt $OUT/$SC-paper.log 2>/dev/null; (cd /tmp/stack; find . -path ./paper/world -prune -o -path "*/lib/*" -prune -o -name "*.yml" -print -o -name "*.toml" -print -o -name "*.conf" -print -o -name "*.json" -print | grep plugins | head -60) > $OUT/$SC-files.txt 2>/dev/null' EXIT
SC=$1; S=/tmp/stack; OUT=/tmp/pm-out; J21=${J21:-java}; J25=${J25:-java}
mkdir -p $OUT $S/paper/plugins $S/vel/plugins
getjar() { curl -fsSL -o "$2" "$1" || { echo "DOWNLOAD FAILED $1"; exit 2; }; }
# --- Paper backend
cd $S/paper
URL=$(curl -fsS "https://fill.papermc.io/v3/projects/paper/versions/1.21.4/builds" | jq -r '[.[]|select(.channel=="STABLE")][0].downloads["server:default"].url'); getjar "$URL" paper.jar
echo eula=true > eula.txt; printf 'online-mode=false\nserver-ip=127.0.0.1\nserver-port=25565\nview-distance=4\nsimulation-distance=4\n' > server.properties
# --- Velocity
cd $S/vel
VU=$(curl -fsS "https://fill.papermc.io/v3/projects/velocity/versions/4.3.1/builds" | jq -r '[.[]|select(.channel=="STABLE")][0].downloads["server:default"].url'); getjar "$VU" velocity.jar
cat > velocity.toml <<'T'
config-version = "2.7"
bind = "127.0.0.1:25577"
motd = "stack"
show-max-players = 20
online-mode = false
force-key-authentication = false
player-info-forwarding-mode = "none"
[servers]
lobby = "127.0.0.1:25565"
try = ["lobby"]
[forced-hosts]
[advanced]
login-ratelimit = 0
T
GH=https://github.com
PROXY=1; PORT=25577; ANSWER=""; EXTRA=""
case $SC in
  limbofilter*) getjar $GH/Elytrium/LimboAPI/releases/download/1.2.0/limboapi-1.2.0.jar plugins/LimboAPI.jar; getjar $GH/Elytrium/LimboFilter/releases/download/1.1.18/limbofilter-1.1.18.jar plugins/LimboFilter.jar; ANSWER=aaa; CFG=plugins/limbofilter/config.yml ;;
  sonar-velocity*) getjar $GH/jonesdevelopment/sonar/releases/download/2.1.53/Sonar-Velocity.jar plugins/Sonar.jar; ANSWER=aaaaa,aaaa,aaa,aaaaaa; CFG=plugins/sonar/config.yml ;;
  sonar-paper*) PROXY=0; PORT=25565; getjar $GH/jonesdevelopment/sonar/releases/download/2.1.53/Sonar-Paper.jar $S/paper/plugins/Sonar.jar; ANSWER=aaaaa,aaaa,aaa,aaaaaa; CFG=plugins/Sonar/config.yml ;;
  epicguard-velocity*) getjar https://cdn.modrinth.com/data/Z5ayyqQS/versions/D1OCsYIK/EpicGuardVelocity-7.6.1.jar plugins/EpicGuard.jar; CFG=plugins/epicguard/settings.conf ;;
  ultimateantibot-velocity*) getjar https://cdn.modrinth.com/data/K5DNl62U/versions/uts8tVPz/UltimateAntibot-velocity-4.1.2-ABYSS.jar plugins/UltimateAntiBot.jar; CFG=plugins/UltimateAntiBot/config.yml ;;
  justcaptcha-velocity*) getjar $GH/Elytrium/LimboAPI/releases/download/1.2.0/limboapi-1.2.0.jar plugins/LimboAPI.jar; getjar 'https://cdn.modrinth.com/data/yxp7U0jM/versions/Ou6KMNZs/justcaptcha%201.2.0.jar' plugins/JustCaptcha.jar; ANSWER=aaa; CFG=plugins/prostocaptcha/config.yml; STAYS=20 ;;
  authme-paper-relogin*) PROXY=0; PORT=25565; getjar $GH/AuthMe/AuthMeReloaded/releases/download/6.0.1/AuthMe-6.0.1-Spigot-Legacy.jar $S/paper/plugins/AuthMe.jar; CFG=plugins/AuthMe/config.yml; export COMMANDS="/register Pw12345! Pw12345!;/login Pw12345!"; export REJOIN=1; export JOINCMD="/login Pw12345!"; export STAYS=25 ;;
  authme-paper*) PROXY=0; PORT=25565; getjar $GH/AuthMe/AuthMeReloaded/releases/download/6.0.1/AuthMe-6.0.1-Spigot-Legacy.jar $S/paper/plugins/AuthMe.jar; CFG=plugins/AuthMe/config.yml; export COMMANDS="/register Pw12345! Pw12345!"; export STAYS=35 ;;
  *) echo "unknown scenario $SC"; exit 2 ;;
esac
start() { # $1 = paper|vel
  if [ $1 = paper ]; then cd $S/paper; (setsid nohup $J21 -Xmx1G -jar paper.jar --nogui > log.txt 2>&1 < /dev/null &); else cd $S/vel; (setsid nohup $J25 -Xmx512M -jar velocity.jar > log.txt 2>&1 < /dev/null &); fi
  for i in $(seq 120); do grep -q "Done (" $S/$1/log.txt 2>/dev/null && return 0; sleep 2; done; echo "$1 did not start"; tail -20 $S/$1/log.txt; return 1; }
stopall() { pkill -f velocity.jar; pkill -f paper.jar; sleep 4; }
# first boot of the plugin host to generate its config, then patch it
HOST_DIR=$([ $PROXY = 1 ] && echo vel || echo paper)
[ $PROXY = 1 ] && start paper
start $HOST_DIR || exit 3
sleep ${GEN_WAIT:-15}; stopall
cd $S/$HOST_DIR; [ -f "$CFG" ] || { echo "config $CFG missing"; ls -R plugins | head -30; CFG=$(find plugins -name 'config.y*ml' ! -path '*bStats*' | head -1); echo "using $CFG"; [ -n "$CFG" ] || exit 3; }
cp $CFG $OUT/$SC-config-default.txt
CFGP=$S/$HOST_DIR/$CFG SC=$SC python3 - <<'PY'
import os,re
p=os.environ['CFGP'];sc=os.environ['SC'];s=open(p).read()
def sub(pat,rep,cnt=1):
    global s
    n=re.subn(pat,rep,s,count=cnt,flags=re.M); s=n[0]
    if n[1]==0: print('PATCH MISSED:',pat)
if sc.startswith('limbofilter'):
    sub(r'^(\s+pattern: ).*$',r'\1"a"'); sub(r'^(\s+length: )\d+',r'\g<1>3')
    if 'reconnect' in sc: sub(r'^(\s+need-to-reconnect: )\d+',r'\g<1>0')
    if 'captchaonly' in sc: sub(r'^(\s*check-state: ).*$',r'\1ONLY_CAPTCHA')
if sc.startswith('epicguard') and 'strict' in sc:
    sub(r"(reconnect-check \{\n(?:.*\n)*?\s+check-mode=)\w+",r"\1ALWAYS"); sub(r"(server-list-check \{\n(?:.*\n)*?\s+check-mode=)\w+",r"\1ALWAYS")
if sc.startswith('authme') and 'relogin' in sc:
    sub(r"(^\s+sessions:\n\s+# .*\n(?:\s+#.*\n)*\s+enabled: )\w+|(^\s+sessions:\n\s+enabled: )\w+",lambda m:(m.group(1) or m.group(2))+'false')
if sc.startswith('justcaptcha'):
    sub(r'^(\s+alphabet: ).*$',r'\1"a"'); sub(r'^(\s+code-length: )\d+',r'\g<1>3')
if sc.startswith('sonar') and 'captcha' in sc:
    sub(r"^(\s+alphabet: ).*$",r"\1'a'")
    sub(r"(map-captcha:\n(?:.*\n)*?\s+timing: )\w+",r"\1ALWAYS")
    sub(r"^(\s+max-tries: )\d+",r"\g<1>10"); sub(r"^(\s+max-duration: )\d+",r"\g<1>60000")
open(p,'w').write(s)
PY
grep -n -i "alphabet\|characters\|captcha" $CFG | head -40 | cut -c1-160
cp $CFG $OUT/$SC-config-used.txt
[ $PROXY = 1 ] && start paper
start $HOST_DIR || exit 3
cd /tmp/afk-src 2>/dev/null || cd "$GITHUB_WORKSPACE"
NOH=; HMS=; case $SC in *nohold*) NOH=1;; esac; case $SC in *auto*) MCV=auto;; esac; case $SC in *hold[0-9]*) HMS=$(echo $SC | sed 's/.*hold//');; esac; [ -n "$HMS" ] && export AFK_HOLD_MS=$HMS; AFK_NOHOLD=$NOH HOST=127.0.0.1 PORT=$PORT ANSWER=$ANSWER SC=$SC OUT=$OUT REJOIN=1 STAY=${STAYS:-15} MC_VERSION=${MCV:-1.21.4} MAXWAIT=100 node test/plugin-matrix.js | tee $OUT/$SC-run.log
RC=${PIPESTATUS[0]}
cp $S/vel/log.txt $OUT/$SC-velocity.log 2>/dev/null; cp $S/paper/log.txt $OUT/$SC-paper.log 2>/dev/null
exit $RC
