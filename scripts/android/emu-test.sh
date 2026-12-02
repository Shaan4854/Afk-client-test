#!/usr/bin/env bash
# Runs inside the Android emulator (x86_64) on the CI runner. The Minecraft server is the runner's own local Paper (10.0.2.2 from the emulator).
set -euo pipefail
OUT=android-out; mkdir -p $OUT; : > $OUT/metrics.md
diag() { adb logcat -d > $OUT/logcat.txt 2>&1 || true; adb exec-out screencap -p > $OUT/fail-screen.png 2>/dev/null || true; adb shell pidof com.afk.client > $OUT/pid.txt 2>&1 || true; grep -iE 'com.afk|AndroidRuntime|FATAL|libnode|dlopen|UnsatisfiedLink|node-main|F DEBUG|signal [0-9]+' $OUT/logcat.txt | head -80 > $OUT/logcat-afk.txt || true; }
trap diag EXIT
APK=android/app/build/outputs/apk/debug/app-debug.apk
PKG=com.afk.client
adb install -r $APK
adb shell pm grant $PKG android.permission.POST_NOTIFICATIONS || true
adb shell am start -n $PKG/.MainActivity
adb forward tcp:3000 tcp:3000
for i in $(seq 40); do curl -fsS localhost:3000/api/health >/dev/null 2>&1 && break; sleep 3; done
curl -fsS localhost:3000/api/health || { adb logcat -d | tail -60; echo "Node did not come up in the app"; exit 1; }
TOK=$(adb shell run-as $PKG cat shared_prefs/afk.xml | tr -d '\r' | sed -n 's/.*name="token">\([^<]*\)<.*/\1/p')
[ -n "$TOK" ] || { echo "no token"; exit 1; }
api() { curl -fsS -H "x-admin-token: $TOK" -H 'content-type: application/json' "$@"; }
sleep 5; adb exec-out screencap -p > $OUT/01-dashboard-empty.png
echo "Node in the app: $(adb shell run-as $PKG sh -c 'cat /proc/version' | head -c 60 | tr -d '\r')" >> $OUT/metrics.md
echo "| bots | connected | app PSS MB | app RSS MB | CPU % of one core (20 s) |" >> $OUT/metrics.md; echo "|---|---|---|---|---|" >> $OUT/metrics.md
made=0
sample() { # $1 = target bot count
  local want=$1
  while [ $made -lt $want ]; do
    made=$((made+1))
    api -X POST localhost:3000/api/bots -d "{\"name\":\"emu$made\",\"host\":\"10.0.2.2\",\"port\":25565,\"username\":\"EmuBot$made\",\"version\":\"1.21.4\",\"auth\":\"offline\"}" >/dev/null
    api -X POST localhost:3000/api/bots/$made/start >/dev/null
    sleep 4
  done
  local conn=0
  for i in $(seq 60); do conn=$(api localhost:3000/api/bots | jq '[.[]|select(.status.connected==true)]|length'); [ "$conn" -ge "$want" ] && break; sleep 3; done
  [ "$conn" -ge "$want" ] || { api localhost:3000/api/bots | jq -c '.[]|{id,state,connected:.status.connected}'; echo "only $conn of $want bots connected"; exit 1; }
  sleep 30
  local pid=$(adb shell pidof $PKG | tr -d '\r' | awk '{print $1}')
  local pss=$(adb shell dumpsys meminfo $PKG | tr -d '\r' | awk '/TOTAL PSS:/{print int($3/1024); exit} /^ *TOTAL +[0-9]/{print int($2/1024); exit}')
  local rss=$(adb shell grep VmRSS /proc/$pid/status | tr -d '\r' | awk '{print int($2/1024)}')
  local t1=$(adb shell cat /proc/$pid/stat | tr -d '\r' | awk '{print $14+$15}'); sleep 20
  local t2=$(adb shell cat /proc/$pid/stat | tr -d '\r' | awk '{print $14+$15}')
  local cpu=$(( (t2 - t1) * 100 / 100 / 20 ))   # clock ticks (100/s) over 20 s -> percent of one core
  echo "| $want | $conn | $pss | $rss | $cpu |" >> $OUT/metrics.md
  adb exec-out screencap -p > $OUT/0${want}-dashboard-$want-bots.png
}
sample 1; sample 3; sample 5
# Dashboard page must show bots: read the live DOM state through the API as well
api localhost:3000/api/bots | jq -c '.[]|{id,name,state,connected:.status.connected,pid}' >> $OUT/bots.jsonl
cat $OUT/metrics.md
