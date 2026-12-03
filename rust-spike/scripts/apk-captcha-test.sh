#!/usr/bin/env bash
# Full end-to-end map-captcha PASS test on OUR OWN Sonar server (real Sonar
# plugin, one-letter alphabet so the answer is known: "aaa" or "aaaa"). The
# signed release APK runs in the Android emulator; the bot is started through
# the app's own web-UI API (the phone's Start-button path); the test waits
# for the captcha banner, submits the known answer through the same API the
# banner's Submit button uses, and asserts the bot passes verification and
# stays joined. Own local server only; the bot itself never solves anything -
# the test types the answer exactly like a human would.
set -e
DIR=${DIR:-/tmp/mc-sonar}
LOG=$DIR/log.txt
mkdir -p apk-cap
APK=apk-in/afk-rust.apk

# 1. Own Sonar server with a known captcha answer.
SONAR_ALPHABET=a bash rust-spike/scripts/start-sonar-paper.sh
grep -c "alphabet: a$" $DIR/plugins/Sonar/config.yml

# 2. Emulator + app Start path (same as apk-battlepie-test.sh).
adb wait-for-device
adb shell 'while [ -z "$(getprop sys.boot_completed)" ]; do sleep 5; done'
adb install -r "$APK" | tee apk-cap/install.txt
adb shell pm grant gg.afk.rust android.permission.POST_NOTIFICATIONS || true
adb logcat -c
adb shell "am start -n gg.afk.rust/.MainActivity --ei count 0 --ez autostart true"
adb forward tcp:8765 tcp:8765
t0=$(date +%s)
until curl -sf http://127.0.0.1:8765/api/bots > /dev/null 2>&1; do
  if [ $(( $(date +%s) - t0 )) -gt 120 ]; then echo "FAIL: web UI never came up"; exit 1; fi
  sleep 2
done
curl -sf -X POST http://127.0.0.1:8765/api/bots -H 'Content-Type: application/json' \
  -d '{"username":"EmuCap","host":"10.0.2.2","port":25565}' | tee apk-cap/add.json
ID=$(curl -s http://127.0.0.1:8765/api/bots | jq -r '[.[]|select(.name=="EmuCap")][0].id // 0')
echo "bot id: $ID"
curl -s -X POST http://127.0.0.1:8765/api/bots/$ID/start -H 'Content-Type: application/json' -d '{}' > /dev/null

# 2b. Start/Stop button state: the bot must read "running" while CONNECTING,
# not only after join (the phone bug), and the build label must be served.
RUNOK=0
t0=$(date +%s)
while [ $(( $(date +%s) - t0 )) -lt 30 ]; do
  curl -s http://127.0.0.1:8765/api/bots > apk-cap/api-bots-start.json || true
  grep -q '"state":"running"' apk-cap/api-bots-start.json && { RUNOK=1; break; }
  sleep 2
done
[ $RUNOK -eq 1 ] || { echo "FAIL: state never flipped to running after Start (button-state regression)"; exit 1; }
curl -s "http://127.0.0.1:8765/api/poll?bot=$ID&after=0" | grep -q '"version":"' || { echo "FAIL: no build version label in /api/poll"; exit 1; }

# 3. Wait for the captcha banner (needsHuman + a map image).
CAP=0
t0=$(date +%s)
while [ $(( $(date +%s) - t0 )) -lt 150 ]; do
  curl -s "http://127.0.0.1:8765/api/poll?bot=$ID&after=0" > apk-cap/api-poll.json || true
  if grep -q '"needsHuman":"captcha"' apk-cap/api-poll.json; then CAP=1; break; fi
  sleep 3
done
sleep 2
curl -s "http://127.0.0.1:8765/api/poll?bot=$ID&after=0" > apk-cap/api-poll.json || true
curl -s http://127.0.0.1:8765/api/bots > apk-cap/api-bots.json || true
adb exec-out screencap -p > apk-cap/app-banner.png
if [ $CAP -ne 1 ]; then
  echo "FAIL: captcha banner never appeared"
  jq -r '.logs[]? | .msg' apk-cap/api-poll.json | tail -20
  adb logcat -d -s AFKRUST:I > apk-cap/logcat.txt || true
  exit 1
fi
grep -q '"mapId"' apk-cap/api-poll.json || { echo "FAIL: banner without a map image"; exit 1; }
echo "banner up with map; sending the known answer through the app's captcha API"

# 4. Submit the known answer exactly like the banner's Submit button does.
#    The answer is 3-4 chars of the one-letter alphabet: "aaa" or "aaaa".
PASS=0
for ANS in aaa aaaa; do
  curl -s -X POST http://127.0.0.1:8765/api/bots/$ID/captcha -H 'Content-Type: application/json' \
    -d "{\"answer\":\"$ANS\"}" | tee -a apk-cap/answers.json
  t0=$(date +%s)
  while [ $(( $(date +%s) - t0 )) -lt 12 ]; do
    curl -s "http://127.0.0.1:8765/api/poll?bot=$ID&after=0" > apk-cap/api-poll.json || true
    # Pass = the designed Sonar kick after a successful verification. The
    # stale "joined" log line is present from the first limbo join and the
    # banner flag clears optimistically on submit, so neither proves a pass.
    if grep -q 'successfully passed the verification' apk-cap/api-poll.json; then PASS=1; break; fi
    # A known miss is reported within a second. Send the next length at once:
    # sitting out a long window hits Sonar's own ~30s verification cutoff and
    # the second answer then lands on a dead connection (n130/n132).
    grep -qi 'wrong answer' apk-cap/api-poll.json && break
    sleep 1
  done
  [ $PASS -eq 1 ] && break
  echo "answer $ANS did not pass within 12s, trying the next length"
done

# 5. Stay-joined proof: 15s of quiet, then final state + screenshot + logs.
sleep 15
curl -s "http://127.0.0.1:8765/api/poll?bot=$ID&after=0" > apk-cap/api-poll.json || true
curl -s http://127.0.0.1:8765/api/bots > apk-cap/api-bots.json || true
adb exec-out screencap -p > apk-cap/app-passed.png
adb logcat -d -s AFKRUST:I > apk-cap/logcat.txt || true
echo "=== app Console lines ==="
jq -r '.logs[]? | .msg' apk-cap/api-poll.json | tail -30
echo "=== server log (join + verification) ==="
grep -iE "EmuCap|verified|captcha" "$LOG" | tail -10 || true

curl -s -X POST http://127.0.0.1:8765/api/bots/$ID/stop -H 'Content-Type: application/json' -d '{}' > apk-cap/api-stop-resp.json || true
echo "stop response: $(cat apk-cap/api-stop-resp.json 2>/dev/null)"
STOPOK=0
t0=$(date +%s)
while [ $(( $(date +%s) - t0 )) -lt 20 ]; do
  curl -s http://127.0.0.1:8765/api/bots > apk-cap/api-bots-stop.json || true
  grep -q '"state":"stopped"' apk-cap/api-bots-stop.json && { STOPOK=1; break; }
  sleep 2
done
if [ $STOPOK -ne 1 ]; then
  adb logcat -d -s AFKRUST:I > apk-cap/logcat-stop.txt || true
  echo "FAIL: state never flipped back to stopped after Stop"; exit 1
fi

# Assertions.
cp "$LOG" apk-cap/mc-server-log.txt 2>/dev/null || true
[ $PASS -eq 1 ] || { echo "FAIL: bot never passed the captcha"; exit 1; }
grep -q "captcha answer sent by the human" apk-cap/api-poll.json || { echo "FAIL: no answer-relay console line"; exit 1; }
grep -q "EmuCap joined the game" "$LOG" || { echo "FAIL: server never saw the join"; exit 1; }
grep -q "joined: EmuCap" apk-cap/logcat.txt || { echo "FAIL: logcat has no joined alert"; exit 1; }
# Exactly ONE reconnect is the designed Sonar-on-Paper flow: Sonar kicks
# after a successful verification ("play when you reconnect") and the
# auto-reconnect then joins the real world and stays. Two or more = a loop.
NREC=$(jq -r '.logs[]? | .msg' apk-cap/api-poll.json | grep -c "Reconnecting" || true)
[ "${NREC:-0}" -le 1 ] || { echo "FAIL: bot reconnect-looped after passing ($NREC reconnects)"; exit 1; }
grep -q '"state":"running"' apk-cap/api-bots.json || { echo "FAIL: bot not running at the end"; exit 1; }
echo "APK-CAPTCHA E2E OK (banner -> known answer -> verified -> stayed joined)"
