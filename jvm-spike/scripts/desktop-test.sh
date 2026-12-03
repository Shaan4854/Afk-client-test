#!/usr/bin/env bash
# Desktop JVM run of the engine against our own local Paper 1.21.4 (own server in the runner).
# Join, chat, keepalive (stay > 70 s), kick -> auto reconnect, Stop stays stopped, 3 bots RSS.
set -u
cd "$(dirname "$0")/../.."
. jvm-spike/scripts/lib.sh
LOG=/tmp/mc/log.txt; OUT=desktop-out; mkdir -p $OUT; FAIL=0
ok() { echo "PASS: $1" | tee -a $OUT/verdict.txt; }
bad() { echo "FAIL: $1" | tee -a $OUT/verdict.txt; FAIL=1; }
rm -rf /tmp/afkdata
jvm-spike/engine/build/install/engine/bin/engine /tmp/afkdata 8765 > $OUT/engine.log 2>&1 &
EPID=$!
wait_for 30 "curl -sf $API/api/bots >/dev/null" || { bad "engine did not start"; exit 1; }
api POST /api/bots '{"username":"JvmA","host":"127.0.0.1","port":25565}' >/dev/null
wait_for 60 "is_joined JvmA" && ok "JvmA joined" || bad "JvmA never joined"
api POST /api/bots/0/command '{"line":"hello from jvm"}' >/dev/null
wait_for 10 "grep -q '<JvmA> hello from jvm' $LOG" && ok "chat line reached the server" || bad "chat not seen on server"
echo "stay connected 75 s (keepalive every 15 s from the server)"; sleep 75
is_joined JvmA && ok "still joined after 75 s (keepalive + tick end ok)" || bad "dropped during idle"
J0=$(joined_in $LOG JvmA)
echo "kick JvmA" > /tmp/mc/in.fifo
wait_for 40 "[ \$(joined_in $LOG JvmA) -gt $J0 ]" && ok "auto reconnect after kick" || bad "no reconnect after kick"
api POST /api/bots/0/stop '{}' >/dev/null; sleep 8
J1=$(joined_in $LOG JvmA); sleep 10
[ "$(joined_in $LOG JvmA)" = "$J1" ] && [ "$(state_of JvmA | cut -d' ' -f1)" = stopped ] && ok "Stop stays stopped" || bad "bot came back after Stop"
api POST /api/bots/0/start '{}' >/dev/null
wait_for 40 "is_joined JvmA" && ok "Start again joins" || bad "restart failed"
for n in JvmB JvmC; do api POST /api/bots "{\"username\":\"$n\",\"host\":\"127.0.0.1\",\"port\":25565}" >/dev/null; done
wait_for 60 "is_joined JvmB && is_joined JvmC" && ok "3 bots joined" || bad "3 bots did not all join"
sleep 30
echo "{\"bots\":3,\"rss_mb\":$(awk '/VmRSS/{printf "%.1f",$2/1024}' /proc/$EPID/status 2>/dev/null || echo 0)}" | tee $OUT/rss.jsonl
curl -s $API/api/poll?bot=0\&after=0 > $OUT/poll.json
cp /tmp/mc/log.txt $OUT/paper.log 2>/dev/null
kill $EPID 2>/dev/null
exit $FAIL
