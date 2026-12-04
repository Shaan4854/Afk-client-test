#!/usr/bin/env bash
# Remote-mode open + local engine start on the 16 KB-page emulator image (x86_64): page size, whether Remote mode opens without loading the Node runtime, whether the local engine starts. Informational; never fails the job.
OUT=android-out; mkdir -p $OUT; R=$OUT/arm-results.md; : > $R
PKG=com.afk.client; APK=android/app/build/outputs/apk/debug/app-debug.apk
say() { echo "$*" | tee -a $R; }
adb wait-for-device; for i in $(seq 120); do [ "$(adb shell getprop sys.boot_completed | tr -d '\r')" = 1 ] && break; sleep 5; done
say "- abi: $(adb shell getprop ro.product.cpu.abi | tr -d '\r')"
say "- sdk: $(adb shell getprop ro.build.version.sdk | tr -d '\r')"
say "- PAGE_SIZE: $(adb shell getconf PAGE_SIZE | tr -d '\r')"
adb install -r $APK > $OUT/install.txt 2>&1; say "- install: $(tail -1 $OUT/install.txt)"
adb shell pm grant $PKG android.permission.POST_NOTIFICATIONS || true
# Remote mode: stub dashboard on the runner (10.0.2.2:8099); the app must open it without loading libnode
mkdir -p /tmp/stub; echo '<html><body style="background:#0d1117;color:#7ee787;font:24px sans-serif"><h2>Remote dashboard stub reached</h2></body></html>' > /tmp/stub/app.html
(cd /tmp/stub && python3 -m http.server 8099 --bind 0.0.0.0 > /tmp/stub.log 2>&1 &)
adb shell am start -n $PKG/.MainActivity --ez noprompt true; sleep 3; adb shell am force-stop $PKG
adb shell "run-as $PKG sh -c 'mkdir -p shared_prefs; printf \"<?xml version=\\\"1.0\\\" encoding=\\\"utf-8\\\" standalone=\\\"yes\\\" ?><map><string name=\\\"mode\\\">remote</string><string name=\\\"rurl\\\">http://10.0.2.2:8099</string><string name=\\\"rtoken\\\">x</string></map>\" > shared_prefs/afk.xml'"
adb logcat -c; adb shell am start -n $PKG/.MainActivity --ez noprompt true; sleep 45
adb exec-out screencap -p > $OUT/arm-remote.png
adb logcat -d > $OUT/remote-logcat.txt; adb shell run-as $PKG cat shared_prefs/afk.xml > $OUT/prefs-remote.txt 2>&1
say "- prefs at remote launch: $(tr -d "\r\n" < $OUT/prefs-remote.txt | cut -c1-200)"
say "- remote phase fatal: $(grep -cE "Fatal signal|FATAL EXCEPTION" $OUT/remote-logcat.txt)"
say "- remote mode: app process alive=$(adb shell pidof $PKG | tr -d '\r' | grep -c .) ; stub requests=$(grep -c 'GET /app.html' /tmp/stub.log) ; node-main thread/libnode load in logcat=$(adb logcat -d | grep -ciE 'node-main|libnode')"
adb logcat -d | grep -E 'Fatal signal|FATAL EXCEPTION' | head -3 >> $R
# Local mode
adb shell am force-stop $PKG
adb shell "run-as $PKG sh -c 'printf \"<?xml version=\\\"1.0\\\" encoding=\\\"utf-8\\\" standalone=\\\"yes\\\" ?><map><string name=\\\"mode\\\">local</string></map>\" > shared_prefs/afk.xml'"
adb logcat -c; adb shell am start -n $PKG/.MainActivity --ez noprompt true
adb forward tcp:3000 tcp:3000; up=0
for i in $(seq 70); do curl -fsS localhost:3000/api/health >/dev/null 2>&1 && { up=1; break; }; adb shell pidof $PKG >/dev/null 2>&1 || { sleep 10; adb shell pidof $PKG >/dev/null 2>&1 || break; }; sleep 6; done
adb exec-out screencap -p > $OUT/arm-local.png
say "- local engine health up: $up (waited $((i*6)) s max)"
adb logcat -d > $OUT/arm-logcat.txt; grep -E 'Fatal signal|FATAL EXCEPTION|UnsatisfiedLink|dlopen failed.*afk' $OUT/arm-logcat.txt | head -5 | tee -a $R
if [ $up = 1 ]; then
  TOK=$(adb shell run-as $PKG cat shared_prefs/afk.xml | tr -d '\r' | sed -n 's/.*name="token">\([^<]*\)<.*/\1/p')
  api() { curl -fsS -H "x-admin-token: $TOK" -H 'content-type: application/json' "$@"; }
  api -X POST localhost:3000/api/bots -d '{"name":"arm1","host":"10.0.2.2","port":25565,"username":"ArmBot1","version":"1.21.4","auth":"offline"}' >/dev/null && api -X POST localhost:3000/api/bots/1/start >/dev/null
  j=0; for i in $(seq 60); do j=$(api localhost:3000/api/bots | jq '[.[]|select(.status.connected==true)]|length'); [ "$j" -ge 1 ] && break; sleep 5; done
  say "- bot joined local Paper: $j"; adb exec-out screencap -p > $OUT/arm-joined.png
fi
exit 0
