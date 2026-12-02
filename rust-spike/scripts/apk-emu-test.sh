#!/usr/bin/env bash
# Runs on the CI host inside the android-emulator-runner step. Installs the signed RELEASE apk, starts one bot
# through the app against the local Paper (10.0.2.2), checks the updater against a fake GitHub releases feed
# (newer, and not-newer), stops the bots and takes a real screenshot. Own local server only.
set -e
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
adb shell am start -n gg.afk.rust/.MainActivity --es host 10.0.2.2 --ei count 1 --es prefix Cmp --ez autostart true \
  --es update_api http://10.0.2.2:8099/releases.json --ez update_download true
t0=$(date +%s)
while [ $(( $(date +%s) - t0 )) -lt 150 ]; do
  grep -q "Cmp0 joined the game" /tmp/mc/log.txt 2>/dev/null && break
  sleep 3
done
sleep 10
adb exec-out screencap -p > apk-out/app-running.png
adb logcat -d -s AFKRUST:I > apk-out/logcat-1.txt
# F14: the app must render a server-opened menu in its inventory panel and send real clicks.
# The Cmp* join kit has a "Server Compass" in hotbar 4; use_item makes the bot right-click it.
adb shell am start -n gg.afk.rust/.MainActivity --es use_item compass
t0=$(date +%s)
while [ $(( $(date +%s) - t0 )) -lt 60 ]; do
  grep -q "CMP-OPENED Cmp0" /tmp/mc/log.txt 2>/dev/null && break
  sleep 3
done
sleep 5  # let the @@STATE push reach the app and the grid render
adb exec-out screencap -p > apk-out/app-inventory.png
adb logcat -d -s AFKRUST:I > apk-out/logcat-menu.txt
# Lifesteal is slot 12 in the plugin's Game Menu; click it through the app's command hook.
adb shell am start -n gg.afk.rust/.MainActivity --ei click_slot 12 --es click_button left
t0=$(date +%s)
while [ $(( $(date +%s) - t0 )) -lt 40 ]; do
  grep -q "CMP-OK Cmp0 lifesteal" /tmp/mc/log.txt 2>/dev/null && break
  sleep 3
done
sleep 3
adb exec-out screencap -p > apk-out/app-inventory-click.png
# not-newer feed: must not offer an update
adb shell am start -n gg.afk.rust/.MainActivity --es update_api http://10.0.2.2:8099/old.json --ez update_download false
sleep 6
# stop through the app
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
newer=$(has "UPDATE-CHECK latest=$((CUR+1000)) current=$CUR newer=true")
dl=$(grep -E "UPDATE-DOWNLOADED bytes=[0-9]{6,} pkg=gg.afk.rust apkVersionCode=$CUR" apk-out/logcat.txt >/dev/null && echo true || echo false)
notnewer=$(has "UPDATE-CHECK latest=$CUR current=$CUR newer=false")
stopped=$(has "stop requested")
shaok=$(has "UPDATE-SHA256-OK")
ok=true
for v in $joined $left $inst $newer $dl $notnewer $stopped $menuopen $menuinapp $menunamed $appclick $shaok; do [ "$v" = true ] || ok=false; done
echo "{\"test\":\"APK-release-emulator\",\"version_code\":$CUR,\"installed\":$inst,\"bot_joined_via_app\":$joined,\"update_newer_detected\":$newer,\"update_apk_downloaded_and_valid\":$dl,\"update_not_offered_when_current\":$notnewer,\"stop_from_app\":$stopped,\"bot_left_after_stop\":$left,\"menu_opened\":$menuopen,\"menu_rendered_in_app\":$menuinapp,\"menu_slots_named\":$menunamed,\"menu_click_from_app\":$appclick,\"update_sha256_verified\":$shaok,\"ok\":$ok}" | tee apk-out/result.jsonl
[ "$ok" = true ]
