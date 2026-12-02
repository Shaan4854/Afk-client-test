#!/usr/bin/env bash
# Runs on the CI host inside the android-emulator-runner step (adb in PATH,
# emulator already booted by the action). Paper 1.21.4 runs on the host bound
# to 0.0.0.0:25565; the emulator reaches it as 10.0.2.2. Own local server only.
set -e
mkdir -p emu-out
adb wait-for-device
adb shell 'while [ -z "$(getprop sys.boot_completed)" ]; do sleep 5; done'
adb push rust-spike/target/x86_64-linux-android/release/azalea-spike /data/local/tmp/azalea-spike
adb shell chmod 755 /data/local/tmp/azalea-spike

joined_count() { grep -c "joined the game" /tmp/mc/log.txt 2>/dev/null || true; }

for n in 1 3 5; do
  adb shell 'pkill -x azalea-spike' || true
  sleep 3
  base=$(joined_count)
  adb shell "nohup /data/local/tmp/azalea-spike $n 10.0.2.2 >/data/local/tmp/spike-$n.err 2>&1 &"
  t0=$(date +%s)
  while [ $(( $(date +%s) - t0 )) -lt 180 ]; do
    [ $(( $(joined_count) - base )) -ge $n ] && break
    sleep 3
  done
  joined=$(( $(joined_count) - base ))
  sleep 5
  PID=$(adb shell 'pgrep -x azalea-spike' | tr -d '\r' | head -1)
  if [ -z "$PID" ]; then
    echo "{\"bots\":$n,\"joined\":$joined,\"alive\":false}" | tee -a emu-out/results.jsonl
    adb shell "cat /data/local/tmp/spike-$n.err" | tail -20 || true
    continue
  fi
  c0=$(adb shell "cat /proc/$PID/stat" | tr -d '\r' | awk '{print $14+$15}')
  w0=$(date +%s)
  rss=""
  for i in $(seq 10); do
    r=$(adb shell "grep VmRSS /proc/$PID/status" | tr -d '\r' | awk '{print $2}')
    [ -n "$r" ] && rss=$r
    sleep 2
  done
  c1=$(adb shell "cat /proc/$PID/stat" | tr -d '\r' | awk '{print $14+$15}')
  w1=$(date +%s)
  python3 - "$n" "$joined" "$rss" "$c0" "$c1" "$w0" "$w1" <<'PY' | tee -a emu-out/results.jsonl
import sys, json
n, joined = int(sys.argv[1]), int(sys.argv[2])
rss_kb = float(sys.argv[3] or 0)
c0, c1, w0, w1 = (float(x) for x in sys.argv[4:8])
rss_mb = rss_kb / 1024
cpu = 100 * ((c1 - c0) / 100) / max(w1 - w0, 1)
print(json.dumps(dict(bots=n, joined=joined, rss_mb=round(rss_mb, 1),
                      rss_per_bot_mb=round(rss_mb / n, 1),
                      cpu_pct_of_one_core=round(cpu, 1),
                      cpu_pct_per_bot=round(cpu / n, 2), alive=True)))
PY
  adb shell 'pkill -x azalea-spike' || true
done
adb shell 'cat /data/local/tmp/spike-*.err' > emu-out/device-err.log 2>/dev/null || true
echo "emu test done"
