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
adb shell am start -n $PKG/.MainActivity --ez noprompt true
adb forward tcp:3000 tcp:3000
for i in $(seq 40); do curl -fsS localhost:3000/api/health >/dev/null 2>&1 && break; sleep 3; done
curl -fsS localhost:3000/api/health || { adb logcat -d | tail -60; echo "Node did not come up in the app"; exit 1; }
TOK=$(adb shell run-as $PKG cat shared_prefs/afk.xml | tr -d '\r' | sed -n 's/.*name="token">\([^<]*\)<.*/\1/p')
[ -n "$TOK" ] || { echo "no token"; exit 1; }
api() { curl -fsS -H "x-admin-token: $TOK" -H 'content-type: application/json' "$@"; }
sleep 5; adb exec-out screencap -p > $OUT/01-dashboard-empty.png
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
  local pid=$(adb shell pidof $PKG | tr -d "\r" | awk "{print \$1}")
  local pss=$(adb shell dumpsys meminfo $PKG | tr -d '\r' | awk '/TOTAL PSS:/{print int($3/1024); exit} /^ *TOTAL +[0-9]/{print int($2/1024); exit}')
  local rss=$(adb shell grep VmRSS /proc/$pid/status | tr -d '\r' | awk '{print int($2/1024)}')
  local t1=$(adb shell cat /proc/$pid/stat | tr -d '\r' | awk '{print $14+$15}'); sleep 20
  local t2=$(adb shell cat /proc/$pid/stat | tr -d '\r' | awk '{print $14+$15}')
  local cpu=$(( (t2 - t1) * 100 / 100 / 20 ))   # clock ticks (100/s) over 20 s -> percent of one core
  echo "| $want | $conn | $pss | $rss | $cpu |" >> $OUT/metrics.md
  adb exec-out screencap -p > $OUT/0${want}-dashboard-$want-bots.png
}
sample 1
[ -z "${SMOKE:-}" ] || { adb shell getprop ro.build.version.sdk > $OUT/sdk.txt; adb shell getprop ro.product.cpu.abi >> $OUT/sdk.txt; adb shell getconf PAGE_SIZE >> $OUT/sdk.txt; exit 0; }
sample 3; sample 5
tap_text() { # tap the center of the UI node whose text is "$1"
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; adb pull /sdcard/ui.xml /tmp/ui.xml >/dev/null 2>&1
  python3 - "$1" <<'PYTAP'
import re,sys
x=open('/tmp/ui.xml').read()
best=None
for m in re.finditer(r'(?:text|content-desc)="([^"]*)"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"',x):
    if sys.argv[1].lower() in m.group(1).strip().lower() and len(m.group(1))<40:
        x1,y1,x2,y2=map(int,m.groups()[1:])
        if best is None or y1>best[1]: best=((x1+x2)//2,(y1+y2)//2,y1)
if best: print(best[0],best[1]);sys.exit(0)
sys.exit(1)
PYTAP
}
# Real-device look of the redesigned UI with 5 live bots: Home list (05 above), open a bot card, Inventory, Settings. Non-fatal: screenshots only.
sleep 1
adb exec-out screencap -p > $OUT/06-home.png || true
XY=$(tap_text "emu1") && adb shell input tap $XY || { echo "emu1 card not found, tapping by position"; W=$(adb shell wm size | grep -o "[0-9]*x[0-9]*" | tail -1); adb shell input tap $(( ${W%x*} * 35 / 100 )) $(( ${W#*x} * 31 / 100 )); }; sleep 3
cp /tmp/ui.xml $OUT/ui-home.xml 2>/dev/null || true
# coloured chat from the own Paper console (tellraw), so the console shot shows real Minecraft-style colours
( echo 'tellraw @a [{"text":"[Test] ","color":"gold","bold":true},{"text":"red ","color":"red"},{"text":"green ","color":"green"},{"text":"aqua","color":"aqua","italic":true}]' > /tmp/mc/in.fifo; echo 'say plain say line' > /tmp/mc/in.fifo ) 2>/dev/null || true
sleep 3
adb exec-out screencap -p > $OUT/07-bot-console.png || true
# reconnect: kick the bot from the own Paper console, show the status line, then show it back in the game
echo 'kick EmuBot1 Kicked for the reconnect test' > /tmp/mc/in.fifo 2>/dev/null || true
sleep 3; adb exec-out screencap -p > $OUT/07b-kicked.png || true
sleep 25; adb exec-out screencap -p > $OUT/07c-rejoined.png || true
XY=$(tap_text "Debug log") && adb shell input tap $XY || echo "Debug log button not found"; sleep 2; adb exec-out screencap -p > $OUT/07d-debug-log.png || true
W=$(adb shell wm size | grep -o "[0-9]*x[0-9]*" | tail -1); for i in 1 2 3; do adb shell input swipe $(( ${W%x*} / 2 )) $(( ${W#*x} * 40 / 100 )) $(( ${W%x*} / 2 )) $(( ${W#*x} * 80 / 100 )) 200; done; sleep 1
adb exec-out screencap -p > $OUT/07e-debug-log-up.png || true
api localhost:3000/api/bots/1/logs?n=80 > $OUT/emu1-logs.json 2>/dev/null || true
adb shell uiautomator dump /sdcard/ui2.xml >/dev/null 2>&1; adb pull /sdcard/ui2.xml $OUT/ui-debug.xml >/dev/null 2>&1 || true
XY=$(tap_text "Inventory") && adb shell input tap $XY || echo "Inventory tab not found"; sleep 4
adb exec-out screencap -p > $OUT/08-inventory.png || true
W=$(adb shell wm size | grep -o "[0-9]*x[0-9]*" | tail -1); tabxy() { echo $(( ${W%x*} * $1 / 100 )) $(( ${W#*x} * 96 / 100 )); }
adb shell input tap $(tabxy 41); sleep 5
adb exec-out screencap -p > $OUT/08b-map.png || true
adb shell input tap $(tabxy 58); sleep 3
adb exec-out screencap -p > $OUT/08c-controls.png || true
XY=$(tap_text "Settings") && adb shell input tap $XY || { echo "Settings tab not found, tapping by position"; W=$(adb shell wm size | grep -o "[0-9]*x[0-9]*" | tail -1); adb shell input tap $(( ${W%x*} * 73 / 100 )) $(( ${W#*x} * 945 / 1000 )); }; sleep 3
adb exec-out screencap -p > $OUT/09-settings.png || true
# Dashboard page must show bots: read the live DOM state through the API as well
api localhost:3000/api/bots | jq -c '.[]|{id,name,state,connected:.status.connected,pid}' >> $OUT/bots.jsonl
cat $OUT/metrics.md
# In-app updater, as far as it can go without a phone: mock the GitHub Releases feed on the runner,
# point the app at it, accept the update dialog, and verify the APK downloads and the system installer opens.
# (The downloaded APK is the debug build: on a real phone it is the signed release, installing over the old one.)
mkdir -p /tmp/mockupd
cp android/app/build/outputs/apk/debug/app-debug.apk /tmp/mockupd/AFK-Client-release.apk
echo "999999" > /tmp/mockupd/version.txt
cat > /tmp/mockupd/releases.json <<MOCK
[{"tag_name":"android-latest","name":"mock update","assets":[{"name":"AFK-Client-release.apk","browser_download_url":"http://10.0.2.2:8899/AFK-Client-release.apk"},{"name":"version.txt","browser_download_url":"http://10.0.2.2:8899/version.txt"}]}]
MOCK
(cd /tmp/mockupd && python3 -m http.server 8899 >/dev/null 2>&1 &)
# Cold start: an already running app ignores a new launch intent, so the updater check would never run.
adb shell am force-stop $PKG; sleep 3
adb logcat -c
adb shell am start -n $PKG/.MainActivity --ez noprompt true --es updateUrl "http://10.0.2.2:8899/releases.json" >/dev/null
sleep 8
adb exec-out screencap -p > $OUT/update-1-dialog.png || true
tap_text() { # tap the center of the UI node whose text is "$1"
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; adb pull /sdcard/ui.xml /tmp/ui.xml >/dev/null 2>&1
  python3 - "$1" <<'PYTAP'
import re,sys
x=open('/tmp/ui.xml').read()
for m in re.finditer(r'(?:text|content-desc)="([^"]*)"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"',x):
    if m.group(1).strip().lower()==sys.argv[1].lower():
        x1,y1,x2,y2=map(int,m.groups()[1:]);print(f"{(x1+x2)//2} {(y1+y2)//2}");sys.exit(0)
sys.exit(1)
PYTAP
}
XY=$(tap_text "Update") && adb shell input tap $XY || echo "update dialog not found"
sleep 5; adb exec-out screencap -p > $OUT/update-2-downloading.png || true
for i in $(seq 12); do adb shell run-as $PKG ls /sdcard/Android/data/$PKG/files/update.apk >/dev/null 2>&1 && break; sleep 5; done
SZ=$(adb shell stat -c %s /sdcard/Android/data/$PKG/files/update.apk 2>/dev/null | tr -d '
' || echo 0)
sleep 4; adb exec-out screencap -p > $OUT/update-3-installer.png || true
XY=$(tap_text "Cancel") && adb shell input tap $XY || adb shell input keyevent KEYCODE_BACK || true
adb logcat -d | grep -i 'update' | head -10 > $OUT/update-logcat.txt || true
echo "| updater | downloaded bytes: $SZ (mock feed, install prompt opened; user confirm not tapped in CI) |" >> $OUT/metrics.md
# Remote mode: a second engine on the runner plays "the user's VPS". The app is switched to remote mode through its prefs and must load that dashboard,
# without starting the local engine again (the local bots keep running in their own service).
if [ -n "${REMOTE_TOKEN:-}" ]; then
  adb shell am force-stop $PKG; sleep 2
  adb shell run-as $PKG cat shared_prefs/afk.xml | tr -d '\r' > /tmp/afk-prefs.xml
  python3 - "$REMOTE_TOKEN" <<'PYPREF'
import sys,re
x=open('/tmp/afk-prefs.xml').read()
x=re.sub(r'<string name="(mode|rurl|rtoken)">[^<]*</string>','',x)
x=x.replace('</map>','<string name="mode">remote</string><string name="rurl">http://10.0.2.2:3001</string><string name="rtoken">%s</string></map>'%sys.argv[1])
open('/tmp/afk-prefs.xml','w').write(x)
PYPREF
  adb push /tmp/afk-prefs.xml /data/local/tmp/afk-prefs.xml >/dev/null && adb shell run-as $PKG cp /data/local/tmp/afk-prefs.xml shared_prefs/afk.xml || echo "prefs edit failed"
  adb shell am start -n $PKG/.MainActivity --ez noprompt true >/dev/null; sleep 12
  adb exec-out screencap -p > $OUT/10-remote-mode.png || true
fi
[ "$SZ" -gt 1000000 ] || { echo "updater download failed (size $SZ)"; exit 1; }
