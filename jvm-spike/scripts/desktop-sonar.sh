#!/usr/bin/env bash
# Own Sonar server, map captcha ALWAYS: the bot must flag the captcha, never chat, never answer, never reconnect-loop.
set -u
cd "$(dirname "$0")/../.."
. jvm-spike/scripts/lib.sh
LOG=/tmp/mc-sonar/log.txt; OUT=sonar-out; mkdir -p $OUT; FAIL=0
ok() { echo "PASS: $1" | tee -a $OUT/verdict.txt; }
bad() { echo "FAIL: $1" | tee -a $OUT/verdict.txt; FAIL=1; }
rm -rf /tmp/afkdata
jvm-spike/engine/build/install/engine/bin/engine /tmp/afkdata 8765 > $OUT/engine.log 2>&1 &
EPID=$!
wait_for 30 "curl -sf $API/api/bots >/dev/null" || { bad "engine did not start"; exit 1; }
api POST /api/bots '{"username":"JvmCap","host":"127.0.0.1","port":25565}' >/dev/null
wait_for 90 "[ \"\$(state_of JvmCap | sed 's/.*needs=//')\" = captcha ]" && ok "captcha flagged for a human" || bad "captcha never flagged"
api GET "/api/poll?bot=0&after=0" > $OUT/poll.json
MID=$(jq -r '.bots[0].status.captcha.mapId // empty' $OUT/poll.json)
[ -n "$MID" ] && api GET "/api/bots/0/mapdata?id=$MID" | jq -e '.colors|length==16384' >/dev/null && ok "map image served to the UI (id $MID, 128x128)" || bad "no map image"
api POST /api/bots/0/command '{"line":"should be refused"}' | tee $OUT/refused.json | grep -q "captcha pending" && ok "chat refused while captcha pending" || bad "chat was not refused"
sleep 50
grep -q "<JvmCap>" $LOG && bad "bot sent chat on the Sonar server" || ok "bot sent no chat/answer"
N=$(grep -c "JvmCap joined the game\|JvmCap\[.*logged in" $LOG); echo "logins on server: $N"
[ "$N" -le 1 ] && ok "no reconnect while parked" || bad "reconnected $N times"
cp $LOG $OUT/sonar.log; kill $EPID
exit $FAIL
