#!/usr/bin/env bash
# Runs the signed RELEASE apk in the Android emulator and starts one bot
# through the APP's own web-UI API (the same code path as the phone's Start
# button) against play.battlepie.net - the user's approved real server.
# Throwaway offline name, ~90s, never answers a captcha. Captures the app's
# Console lines (dns/ping/login/connected/joined stages) and a screenshot as
# the closest CI proof of the real phone path.
set -e
mkdir -p apk-bp
APK=apk-in/afk-rust.apk
adb wait-for-device
adb shell 'while [ -z "$(getprop sys.boot_completed)" ]; do sleep 5; done'
adb install -r "$APK" | tee apk-bp/install.txt
adb shell pm grant gg.afk.rust android.permission.POST_NOTIFICATIONS || true
adb logcat -c
# Start the service with zero CLI-arg bots (CLI bots bypass the app's session
# path); the web UI comes up and we drive it like the Start button does.
adb shell "am start -n gg.afk.rust/.MainActivity --ei count 0 --ez autostart true"
adb forward tcp:8765 tcp:8765
t0=$(date +%s)
until curl -sf http://127.0.0.1:8765/api/bots > /dev/null 2>&1; do
  if [ $(( $(date +%s) - t0 )) -gt 120 ]; then echo "FAIL: web UI never came up"; exit 1; fi
  sleep 2
done
curl -sf -X POST http://127.0.0.1:8765/api/bots -H 'Content-Type: application/json' \
  -d '{"username":"EmuBp","host":"play.battlepie.net","port":25565}' | tee apk-bp/add.json
ID=$(curl -s http://127.0.0.1:8765/api/bots | jq -r '[.[]|select(.name=="EmuBp")][0].id // 0')
echo "bot id: $ID"
curl -s -X POST http://127.0.0.1:8765/api/bots/$ID/start -H 'Content-Type: application/json' -d '{}' > /dev/null
JOINED=0
CAPTCHA=0
t0=$(date +%s)
while [ $(( $(date +%s) - t0 )) -lt 90 ]; do
  curl -s "http://127.0.0.1:8765/api/poll?bot=$ID&after=0" > apk-bp/api-poll.json || true
  if grep -q '"msg":"joined"' apk-bp/api-poll.json; then JOINED=1; break; fi
  if grep -q '"needsHuman":"captcha"' apk-bp/api-poll.json; then CAPTCHA=1; break; fi
  sleep 3
done
sleep 3
curl -s "http://127.0.0.1:8765/api/poll?bot=$ID&after=0" > apk-bp/api-poll.json || true
curl -s http://127.0.0.1:8765/api/bots > apk-bp/api-bots.json || true
adb exec-out screencap -p > apk-bp/app-battlepie.png
adb logcat -d -s AFKRUST:I > apk-bp/logcat.txt || true
# Leave the server as we found it.
curl -s -X POST http://127.0.0.1:8765/api/bots/$ID/stop -H 'Content-Type: application/json' -d '{}' > /dev/null || true
# Show the console lines exactly as the phone would render them.
echo "=== app Console lines ==="
jq -r '.logs[]? | .msg' apk-bp/api-poll.json | tail -40
echo "=== joined=$JOINED captcha=$CAPTCHA ==="
# Proof: the dns stage ran and the bot got past TCP (connected/login/joined)
# or was held for a captcha we refuse to answer.
grep -q '"msg":"dns:' apk-bp/api-poll.json || { echo "FAIL: no dns stage line"; exit 1; }
grep -Eq '"msg":"(connected|login|joined)' apk-bp/api-poll.json || [ $JOINED -eq 1 ] || [ $CAPTCHA -eq 1 ] \
  || { echo "FAIL: no progress past dns"; exit 1; }
[ $JOINED -eq 1 ] || echo "NOTE: no 'joined' within 90s (captcha hold or slow join) - see api-poll.json"
echo "APK-EMU-BATTLEPIE OK"
