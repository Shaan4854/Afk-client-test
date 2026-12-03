#!/usr/bin/env bash
# Runs on the CI host inside the android-emulator-runner step. Installs the signed RELEASE apk, starts one bot
# through the app against the local Paper (10.0.2.2), checks the updater against a fake GitHub releases feed
# (newer, and not-newer), stops the bots and takes a real screenshot. Own local server only.
set -e
trap 'pkill -f "http.server 8099" 2>/dev/null || true' EXIT
mkdir -p apk-out
APK=apk-in/afk-rust.apk
CUR=$(cat apk-in/version-code.txt)
adb wait-for-device
adb shell 'while [ -z "$(getprop sys.boot_completed)" ]; do sleep 5; done'
adb install -r "$APK" | tee apk-out/install.txt
adb shell pm grant gg.afk.rust android.permission.POST_NOTIFICATIONS || true

mkdir -p fake && cp "$APK" fake/app.apk
(cd fake && sha256sum app.apk | awk '{print $1"  afk-rust.apk"}' > app.apk.sha256)
cat > fake/releases.json <<J
[{"tag_name":"rust-v$((CUR+1000))","draft":false,"prerelease":false,"assets":[{"name":"afk-rust.apk","browser_download_url":"http://10.0.2.2:8099/app.apk"},{"name":"afk-rust.apk.sha256","browser_download_url":"http://10.0.2.2:8099/app.apk.sha256"}]},
 {"tag_name":"android-debug-zzz","draft":false,"prerelease":false,"assets":[{"name":"x.apk","browser_download_url":"http://10.0.2.2:8099/app.apk"}]}]
J
cat > fake/old.json <<J
[{"tag_name":"rust-v$CUR","draft":false,"prerelease":false,"assets":[{"name":"afk-rust.apk","browser_download_url":"http://10.0.2.2:8099/app.apk"}]},
 {"tag_name":"rust-v$((CUR-1))","draft":false,"prerelease":false,"assets":[{"name":"afk-rust.apk","browser_download_url":"http://10.0.2.2:8099/app.apk"}]}]
J
(cd fake && setsid nohup python3 -m http.server 8099 --bind 0.0.0.0 >/tmp/fake.log 2>&1 </dev/null &)
sleep 2
adb logcat -c
adb shell "am start -n gg.afk.rust/.MainActivity --es host 10.0.2.2 --ei count 1 --es prefix Cmp --ez autostart true \
  --es env 'WEBUI_TEST=1
RECONNECT=1' \
  --es update_api http://10.0.2.2:8099/releases.json --ez update_download true"
t0=$(date +%s)
while [ $(( $(date +%s) - t0 )) -lt 150 ]; do
  grep -q "Cmp0 joined the game" /tmp/mc/log.txt 2>/dev/null && break
  sleep 3
done
sleep 10
# RAM footprint with 1 bot idle joined on a server (compare with the Node app).
adb shell dumpsys meminfo gg.afk.rust > apk-out/meminfo-1bot-idle.txt 2>&1 || true
echo "MEMINFO-1BOT-IDLE-PSS: $(grep -m1 'TOTAL PSS' apk-out/meminfo-1bot-idle.txt || true)"
grep -m1 'gg.afk.rust (pid' apk-out/meminfo-1bot-idle.txt || true
adb exec-out screencap -p > apk-out/app-running.png
adb logcat -d -s AFKRUST:I > apk-out/logcat-1.txt
# Web UI: the binary serves the app on 127.0.0.1:8765; reach it over adb forward.
python3 -m pip install --quiet pillow >/dev/null 2>&1 || true
adb forward tcp:8765 tcp:8765
t0=$(date +%s)
while [ $(( $(date +%s) - t0 )) -lt 90 ]; do
  curl -sf http://127.0.0.1:8765/api/bots > apk-out/api-bots.json 2>/dev/null && break
  sleep 2
done
sleep 5
adb exec-out screencap -p > apk-out/app-running.png
adb logcat -d -s AFKRUST:I > apk-out/logcat-1.txt

# Movement through the web UI API: hold forward, then release; the position must change.
curl -sf -X POST http://127.0.0.1:8765/api/bots/0/inv/position -H 'Content-Type: application/json' -d '{}' > apk-out/api-pos-before.json || true
curl -sf -X POST http://127.0.0.1:8765/api/bots/0/inv/control -H 'Content-Type: application/json' -d '{"key":"forward","on":true}' || true
sleep 6
curl -sf -X POST http://127.0.0.1:8765/api/bots/0/inv/control -H 'Content-Type: application/json' -d '{"key":"forward","on":false}' || true
curl -sf -X POST http://127.0.0.1:8765/api/bots/0/inv/position -H 'Content-Type: application/json' -d '{}' > apk-out/api-pos-after.json || true

# F14: open the server menu by right-clicking the join-kit compass, through the web UI API.
curl -sf -X POST http://127.0.0.1:8765/api/bots/0/inv/useItem -H 'Content-Type: application/json' -d '{"item":"compass"}' || true
t0=$(date +%s)
while [ $(( $(date +%s) - t0 )) -lt 60 ]; do
  grep -q "CMP-OPENED Cmp0" /tmp/mc/log.txt 2>/dev/null && break
  sleep 3
done
sleep 5  # let the @@STATE push reach the app and the window render
cp /tmp/mc/log.txt apk-out/mc-log.txt 2>/dev/null || true
curl -s "http://127.0.0.1:8765/api/poll?bot=0&after=0" > apk-out/api-poll-menu.json || true
jq -r '.logs[]? | .msg' apk-out/api-poll-menu.json 2>/dev/null | tail -12 || true
curl -sf -X POST http://127.0.0.1:8765/api/bots/0/inv/window -H 'Content-Type: application/json' -d '{}' > apk-out/api-window.json || true
adb logcat -d -s AFKRUST:I > apk-out/logcat-menu.txt
# Lifesteal is slot 12 in the plugin's Game Menu; click it through the web UI API.
curl -sf -X POST http://127.0.0.1:8765/api/bots/0/inv/click -H 'Content-Type: application/json' -d '{"slot":12,"button":"left"}' || true
t0=$(date +%s)
while [ $(( $(date +%s) - t0 )) -lt 40 ]; do
  grep -q "CMP-OK Cmp0 lifesteal" /tmp/mc/log.txt 2>/dev/null && break
  sleep 3
done
sleep 3
curl -sf -X POST http://127.0.0.1:8765/api/bots/0/inv/inventory -H 'Content-Type: application/json' -d '{}' > apk-out/api-inventory.json || true
curl -s "http://127.0.0.1:8765/api/poll?bot=0&after=0" > apk-out/api-poll-click.json || true
jq -r '.logs[]? | .msg' apk-out/api-poll-click.json 2>/dev/null | tail -12 || true

# Chat through the web UI API.
curl -sf -X POST http://127.0.0.1:8765/api/bots/0/command -H 'Content-Type: application/json' -d '{"line":"ci-hello"}' || true
t0=$(date +%s)
while [ $(( $(date +%s) - t0 )) -lt 30 ]; do
  grep -q "<Cmp0> ci-hello" /tmp/mc/log.txt 2>/dev/null && break
  sleep 2
done

# Per-tab screenshots in the WebView (geometry from the live display metrics).
SIZE=$(adb shell wm size | tr -d '\r' | grep -o '[0-9]*x[0-9]*' | head -1)
DENS=$(adb shell wm density | tr -d '\r' | grep -o '[0-9]*' | head -1)
W=${SIZE%x*}; SCALE=$(python3 -c "print(${DENS:-160}/160)")
python3 - "$W" "$SCALE" <<'PY' > /tmp/tabs.env
import sys
w = int(sys.argv[1]); sc = float(sys.argv[2])
cssw = w / sc
y = int((45 + 24 + 24) * sc)  # header + half the tab bar + the Android status bar
for i, name in enumerate(["console", "inventory", "map", "controls", "settings", "more"]):
    print(f'TAP_{name.upper()}="{int((i + 0.5) * cssw / 6 * sc)} {y}"')
PY
. /tmp/tabs.env

# Dismiss the update banner (a native row above the WebView) so the WebView
# geometry matches the tap math above. uiautomator check first: without the
# banner these coordinates land on the header, so only tap when it is shown.
adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 || true
if adb shell cat /sdcard/ui.xml 2>/dev/null | grep -q "Update v"; then
  adb shell input tap $((W - 30)) $(python3 -c "print(int(52*${SCALE}))") || true
  sleep 1
fi
shot_tab() { adb shell input tap $1 $2; sleep 3; adb exec-out screencap -p > "apk-out/app-tab-$3.png"; }
shot_tab $TAP_CONSOLE console || true
shot_tab $TAP_INVENTORY inventory || true
shot_tab $TAP_MAP map || true

# Regression guard: the Inventory tab must render real item cells (chromatic
# slot colors) in its grid area, not an empty page.
python3 - <<'PY2'
from PIL import Image
im = Image.open('apk-out/app-tab-inventory.png').convert('RGB')
w, h = im.size
# The test bot's items (cobblestone, Server Compass) live in hotbar slots
# 36/40, which render in the HOTBAR row (~59-69% down the page). Item cells
# are hsl-colored (chromatic); buttons and panels are not in this band.
chrom = 0
for y in range(int(h*0.59), int(h*0.69)):
    for x in range(0, w, 2):
        r, g, b = im.getpixel((x, y))
        if max(r, g, b) - min(r, g, b) > 30:
            chrom += 1
assert chrom >= 50, f'inventory tab shows no item cells ({chrom} chromatic pixels)'
print(f'inventory cells rendered ({chrom} chromatic pixels)')
PY2

# Captcha banner (rule.md): shows on every tab, has a dismiss X at its top
# corner, never hides the controls. Enable the CI-only needs-human flag,
# then check the banner + X on the Controls tab (d-pad must stay visible).
curl -sf -X POST http://127.0.0.1:8765/api/bots/0/test-human -H 'Content-Type: application/json' -d '{"on":true}' || true
t0=$(date +%s)
while [ $(( $(date +%s) - t0 )) -lt 15 ]; do
  curl -sf "http://127.0.0.1:8765/api/poll?bot=0&after=0" | grep -q '"needsHuman":"captcha"' && break
  sleep 2
done
curl -sf "http://127.0.0.1:8765/api/poll?bot=0&after=0" > apk-out/api-poll-captcha.json || true
shot_tab $TAP_CONTROLS controls
sleep 3
adb exec-out screencap -p > apk-out/app-captcha-raw.png
python3 - <<'PY'
from PIL import Image, ImageDraw
im = Image.open("apk-out/app-captcha-raw.png").convert("RGB")
W, H = im.size
px = im.load()
def close(c, t, tol=40):
    return all(abs(a - b) <= tol for a, b in zip(c, t))
WARN = (255, 204, 102); ERR = (255, 119, 119)
# banner rect = bounding box of warn-colored pixels in the top half
xs, ys = [], []
for y in range(0, H // 2, 2):
    for x in range(0, W, 2):
        if close(px[x, y], WARN):
            xs.append(x); ys.append(y)
assert xs, "no captcha banner found (warn border missing)"
bx0, bx1, by0, by1 = min(xs), max(xs), min(ys), max(ys)
# X glyph = err-colored pixels inside the banner rect
xs, ys = [], []
for y in range(by0, min(by1 + 1, H)):
    for x in range(bx0, min(bx1 + 1, W)):
        if close(px[x, y], ERR):
            xs.append(x); ys.append(y)
assert xs, "no dismiss X found on the captcha banner"
xx0, xx1, xy0, xy1 = min(xs), max(xs), min(ys), max(ys)
d = ImageDraw.Draw(im)
pad = 10
d.rectangle([xx0 - pad, xy0 - pad, xx1 + pad, xy1 + pad], outline=(255, 0, 0), width=4)
im.save("apk-out/app-captcha.png")
with open("/tmp/x.env", "w") as f:
    f.write(f"XX={(xx0 + xx1) // 2} XY={(xy0 + xy1) // 2} BX0={bx0} BX1={bx1} BY0={by0} BY1={by1}\n")
print(f"banner=({bx0},{by0})-({bx1},{by1}) X=({xx0},{xy0})-({xx1},{xy1})")
PY
. /tmp/x.env
export XX XY BX0 BX1 BY0 BY1
# dismiss with the X; the banner must hide (rule.md 1+2) while the bot keeps running
adb shell input tap $XX $XY
sleep 3
adb exec-out screencap -p > apk-out/app-captcha-dismissed.png
python3 - <<'PY'
import os
from PIL import Image
im = Image.open("apk-out/app-captcha-dismissed.png").convert("RGB")
px = im.load()
bx0, bx1 = int(os.environ.get("BX0", 0)), int(os.environ.get("BX1", 0))
by0, by1 = int(os.environ.get("BY0", 0)), int(os.environ.get("BY1", 0))
WARN = (255, 204, 102)
n = 0
for y in range(by0, min(by1 + 1, im.size[1])):
    for x in range(bx0, min(bx1 + 1, im.size[0])):
        if all(abs(a - b) <= 40 for a, b in zip(px[x, y], WARN)):
            n += 1
assert n == 0, f"captcha banner still visible after tapping the X ({n} warn pixels)"
print("banner dismissed by the X")
PY
curl -sf -X POST http://127.0.0.1:8765/api/bots/0/test-human -H 'Content-Type: application/json' -d '{"on":false}' || true

shot_tab $TAP_SETTINGS settings || true
shot_tab $TAP_MORE more || true
# Edit-bot form (visual proof): open the drawer, tap "Edit selected bot", screenshot
HAM=$(python3 -c "print(int(22*${SCALE}),int(45*${SCALE}))")
adb shell input tap $HAM || true
sleep 2
adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 || true
cat > /tmp/find_editbot.py <<'PYEOF'
import sys,re
x=sys.stdin.read()
m=re.search(r'text="Edit selected bot"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"',x)
if not m: m=re.search(r'bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"[^>]*text="Edit selected bot"',x)
if m:
    print((int(m.group(1))+int(m.group(3)))//2, (int(m.group(2))+int(m.group(4)))//2)
PYEOF
EB=$(adb shell cat /sdcard/ui.xml 2>/dev/null | python3 /tmp/find_editbot.py || true)
if [ -n "$EB" ]; then
  adb shell input tap $EB || true
  sleep 2
  adb exec-out screencap -p > apk-out/app-editbot.png
fi
adb shell input tap $HAM || true
sleep 1

# Edit bot: renaming a RUNNING bot must be refused (the registry is keyed by name)
curl -s -X PATCH http://127.0.0.1:8765/api/bots/0 -H 'Content-Type: application/json' -d '{"username":"ShouldNotWork"}' > apk-out/api-edit-running.json || true
grep -q "stop the bot" apk-out/api-edit-running.json && editrun=true || editrun=false

# not-newer feed: must not offer an update
adb shell am start -n gg.afk.rust/.MainActivity --es update_api http://10.0.2.2:8099/old.json --ez update_download false
sleep 6
# Stop bot 0 through the web UI (the app-level stop intent kills the whole
# service, web UI included, so it cannot be used before these API checks).
curl -sf -X POST http://127.0.0.1:8765/api/bots/0/stop -H 'Content-Type: application/json' -d '{}' || true
sleep 5

# Edit bot: on a STOPPED bot, username + host changes apply
curl -s -X PATCH http://127.0.0.1:8765/api/bots/0 -H 'Content-Type: application/json' -d '{"username":"Cmp0Edited","host":"10.0.2.2:25565"}' > apk-out/api-edit-stopped.json || true
grep -q '"username":"Cmp0Edited"' apk-out/api-edit-stopped.json && editstop=true || editstop=false

# stop through the app (whole service; verifies the stop intent path)
adb shell am start -n gg.afk.rust/.MainActivity --ez stop true
sleep 8
adb exec-out screencap -p > apk-out/app-stopped.png

adb logcat -d -s AFKRUST:I > apk-out/logcat.txt
cp /tmp/mc/log.txt apk-out/mc-log.txt || true

pkill -f "http.server 8099" || true
has() { grep -q "$1" apk-out/logcat.txt && echo true || echo false; }
joined=$(grep -q "Cmp0 joined the game" /tmp/mc/log.txt && echo true || echo false)
left=$(grep -q "Cmp0 left the game" /tmp/mc/log.txt && echo true || echo false)
menuopen=$(grep -q "CMP-OPENED Cmp0" /tmp/mc/log.txt && echo true || echo false)
menuinapp=$(grep -q 'INVENTORY .*"title":"Game Menu"' apk-out/logcat-menu.txt && echo true || echo false)
menunamed=$(grep -q 'Lifesteal' apk-out/logcat-menu.txt && echo true || echo false)
appclick=$(grep -q "CMP-OK Cmp0 lifesteal" /tmp/mc/log.txt && echo true || echo false)
inst=$(grep -q Success apk-out/install.txt && echo true || echo false)
apibots=$(grep -q '"name":"Cmp0"' apk-out/api-bots.json && grep -q '"state":"running"' apk-out/api-bots.json && echo true || echo false)
apichat=$(grep -q "<Cmp0> ci-hello" /tmp/mc/log.txt && echo true || echo false)
cat > /tmp/apimoved.py <<'PYEOF'
import json,sys
try:
    a=json.load(open('apk-out/api-pos-before.json')); b=json.load(open('apk-out/api-pos-after.json'))
    d=abs(b.get('x',0)-a.get('x',0))+abs(b.get('z',0)-a.get('z',0))
    sys.exit(0 if d>0.5 else 1)
except Exception: sys.exit(1)
PYEOF
apimoved=$(python3 /tmp/apimoved.py && echo true || echo false)
apiwin=$(grep -q 'Game Menu' apk-out/api-window.json && echo true || echo false)
apicap=$(grep -q '"needsHuman":"captcha"' apk-out/api-poll-captcha.json && echo true || echo false)
newer=$(has "UPDATE-CHECK latest=$((CUR+1000)) current=$CUR newer=true")
dl=$(grep -E "UPDATE-DOWNLOADED bytes=[0-9]{6,} pkg=gg.afk.rust apkVersionCode=$CUR" apk-out/logcat.txt >/dev/null && echo true || echo false)
notnewer=$(has "UPDATE-CHECK latest=$CUR current=$CUR newer=false")
stopped=$(has "stop requested")
shaok=$(has "UPDATE-SHA256-OK")
ok=true
for v in $joined $left $inst $newer $dl $notnewer $stopped $menuopen $menuinapp $menunamed $appclick $shaok $apibots $apichat $apimoved $apiwin $apicap $editrun $editstop; do [ "$v" = true ] || ok=false; done
echo "{\"test\":\"APK-release-emulator\",\"version_code\":$CUR,\"installed\":$inst,\"bot_joined_via_app\":$joined,\"update_newer_detected\":$newer,\"update_apk_downloaded_and_valid\":$dl,\"update_not_offered_when_current\":$notnewer,\"stop_from_app\":$stopped,\"bot_left_after_stop\":$left,\"menu_opened\":$menuopen,\"menu_rendered_in_app\":$menuinapp,\"menu_slots_named\":$menunamed,\"menu_click_from_app\":$appclick,\"update_sha256_verified\":$shaok,\"webui_bots_running\":$apibots,\"webui_chat_sent\":$apichat,\"webui_move\":$apimoved,\"webui_window_title\":$apiwin,\"webui_captcha_flag\":$apicap,\"edit_running_refused\":$editrun,\"edit_stopped_works\":$editstop,\"ok\":$ok}" | tee apk-out/result.jsonl
[ "$ok" = true ]
