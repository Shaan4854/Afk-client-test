#!/usr/bin/env bash
# Runs on the CI host inside the android-emulator-runner step. Emulator reaches the host as 10.0.2.2.
# Phase A: own Paper 1.21.4 -> app + 1 bot, PSS; +2 bots, PSS; chat + kick/reconnect.
# Phase B: own Sonar (map captcha ALWAYS) -> bot must flag the captcha for a human, never chat, never retry.
set -u
cd "$(dirname "$0")/../.."
. jvm-spike/scripts/lib.sh
OUT=emu-out; mkdir -p $OUT; FAIL=0
ok() { echo "PASS: $1" | tee -a $OUT/verdict.txt; }
bad() { echo "FAIL: $1" | tee -a $OUT/verdict.txt; FAIL=1; }
PKG=gg.afk.jvm; ENG=gg.afk.jvm:engine
pss() { # $1 label, $2 bots
  adb shell dumpsys meminfo $ENG > $OUT/meminfo-$1.txt
  local total=$(grep -E "TOTAL PSS:|^ *TOTAL " $OUT/meminfo-$1.txt | head -1 | sed -E 's/.*TOTAL PSS: *([0-9]+).*/\1/; t; s/^ *TOTAL +([0-9]+).*/\1/')
  local main=$(adb shell dumpsys meminfo $PKG | grep -E "TOTAL PSS:|^ *TOTAL " | head -1 | sed -E 's/.*TOTAL PSS: *([0-9]+).*/\1/; t; s/^ *TOTAL +([0-9]+).*/\1/')
  local pid=$(adb shell pidof $ENG | tr -d '\r')
  local rss=$(adb shell "grep VmRSS /proc/$pid/status" | tr -d '\r' | awk '{print $2}')
  local c0=$(adb shell "cat /proc/$pid/stat" | awk '{print $14+$15}'); sleep 20; local c1=$(adb shell "cat /proc/$pid/stat" | awk '{print $14+$15}')
  echo "{\"bots\":$2,\"engine_pss_mb\":$(python3 -c "print(round(${total:-0}/1024,1))"),\"engine_rss_mb\":$(python3 -c "print(round(${rss:-0}/1024,1))"),\"ui_process_pss_mb\":$(python3 -c "print(round(${main:-0}/1024,1))"),\"engine_cpu_pct_of_one_core\":$(python3 -c "print(round(($c1-$c0)/100/20*100,1))")}" | tee -a $OUT/pss.jsonl
}
adb wait-for-device
adb shell 'while [ -z "$(getprop sys.boot_completed)" ]; do sleep 5; done'
adb install -r apk-in/afk-jvm-debug.apk | tee $OUT/install.txt
adb shell pm grant $PKG android.permission.POST_NOTIFICATIONS || true
adb forward tcp:8765 tcp:8765

# ---- Phase A: Paper ----
SERVER_IP=0.0.0.0 bash jvm-spike/scripts/start-paper.sh
LOG=/tmp/mc/log.txt
adb logcat -c
adb shell "am start -n $PKG/.app.MainActivity --ez autostart true"
wait_for 120 "curl -sf $API/api/bots >/dev/null" && ok "engine up inside the app (its own process)" || { bad "engine never came up"; adb logcat -d -s AFKJVM:* AndroidRuntime:E > $OUT/logcat.txt; exit 1; }
sleep 5; adb exec-out screencap -p > $OUT/ui-empty.png
api POST /api/bots '{"username":"EmuA","host":"10.0.2.2","port":25565}' >/dev/null
wait_for 90 "is_joined EmuA" && ok "EmuA joined from the emulator" || { bad "EmuA never joined"; api GET "/api/poll?bot=0&after=0" | jq -r '.logs[]?.msg' | tail -20 | tee $OUT/emua-fail.txt; adb logcat -d | grep -iE "AFKJVM|AndroidRuntime|netty" | tail -40 > $OUT/logcat.txt; }
sleep 40
adb shell input keyevent KEYCODE_HOME; sleep 3   # UI in background, as on a phone that is just running bots
pss 1bot 1
adb shell "am start -n $PKG/.app.MainActivity"; sleep 4; adb exec-out screencap -p > $OUT/ui-1bot.png
api POST /api/bots/0/command '{"line":"hello from the apk"}' >/dev/null
wait_for 10 "grep -q '<EmuA> hello from the apk' $LOG" && ok "chat from the APK reached Paper" || bad "chat missing"
J0=$(joined_in $LOG EmuA); echo "kick EmuA" > /tmp/mc/in.fifo
wait_for 45 "[ \$(joined_in $LOG EmuA) -gt $J0 ]" && ok "auto reconnect after kick (APK)" || bad "no reconnect"
for n in EmuB EmuC; do api POST /api/bots "{\"username\":\"$n\",\"host\":\"10.0.2.2\",\"port\":25565}" >/dev/null; done
wait_for 90 "is_joined EmuA && is_joined EmuB && is_joined EmuC" && ok "3 bots joined" || bad "3 bots not all joined"
sleep 40
adb shell input keyevent KEYCODE_HOME; sleep 3
pss 3bots 3
adb shell "am start -n $PKG/.app.MainActivity"; sleep 4; adb exec-out screencap -p > $OUT/ui-3bots.png
api GET /api/bots > $OUT/bots-3.json
cp $LOG $OUT/paper.log
for i in 0 1 2; do api POST /api/bots/$i/stop '{}' >/dev/null; done; sleep 5
pkill -f paper.jar; sleep 6

# ---- Phase B: Sonar ----
bash jvm-spike/scripts/start-sonar-paper.sh >/dev/null 2>&1 || bad "sonar server did not start"
SL=/tmp/mc-sonar/log.txt
api POST /api/bots '{"username":"EmuCap","host":"10.0.2.2","port":25565}' >/dev/null
CID=$(api GET /api/bots | jq -r '[.[]|select(.name=="EmuCap")][0].id')
wait_for 120 "[ \"\$(state_of EmuCap | sed 's/.*needs=//')\" = captcha ]" && ok "Sonar captcha flagged for a human (APK)" || bad "captcha never flagged"
sleep 3; adb exec-out screencap -p > $OUT/ui-captcha.png
api GET "/api/poll?bot=$CID&after=0" > $OUT/sonar-poll.json
MID=$(jq -r '.bots[]|select(.name=="EmuCap")|.status.captcha.mapId // empty' $OUT/sonar-poll.json)
[ -n "$MID" ] && api GET "/api/bots/$CID/mapdata?id=$MID" | jq -e '.colors|length==16384' >/dev/null && ok "captcha map image served to the app UI" || bad "no captcha image"
sleep 50
grep -q "<EmuCap>" $SL && bad "bot chatted on Sonar" || ok "no chat / answer sent by the bot"
N=$(grep -c "EmuCap\[.*logged in" $SL); [ "$N" -le 1 ] && ok "no reconnect while parked (logins: $N)" || bad "reconnected $N times"
cp $SL $OUT/sonar.log
adb logcat -d | grep -iE "AFKJVM|AndroidRuntime" | tail -30 > $OUT/logcat.txt
exit $FAIL
