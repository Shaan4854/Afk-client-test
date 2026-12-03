#!/usr/bin/env bash
# UI-managed bot: kicked -> auto-reconnects; user Stop -> stays stopped. Own local Paper only.
BIN=${1:-rust-spike/target/release/azalea-spike}
WEBUI=1 WEBUI_PORT=8765 "$BIN" 0 127.0.0.1 > /tmp/rc.log 2>&1 &
sleep 8
curl -s -X POST http://127.0.0.1:8765/api/bots -H 'Content-Type: application/json' -d '{"username":"Rc","host":"127.0.0.1","port":25565}' > /tmp/rc-add.json
cat /tmp/rc-add.json; echo
waitjoin() { local want=$1 t0=$(date +%s); while [ $(( $(date +%s) - t0 )) -lt ${2:-90} ]; do [ "$(grep -c 'Rc joined the game' /tmp/mc/log.txt)" -ge "$want" ] && return 0; sleep 2; done; return 1; }
ID=$(curl -s http://127.0.0.1:8765/api/bots | jq -r '[.[]|select(.name=="Rc")][0].id // 0')
curl -s -X POST http://127.0.0.1:8765/api/bots/$ID/start -H 'Content-Type: application/json' -d '{}' > /dev/null
waitjoin 1 90 && j1=true || j1=false
sleep 3
echo "kick Rc test-kick" > /tmp/mc/in.fifo
waitjoin 2 90 && rej=true || rej=false
sleep 5
curl -s -X POST http://127.0.0.1:8765/api/bots/$ID/stop -H 'Content-Type: application/json' -d '{}' > /dev/null
sleep 35
n=$(grep -c 'Rc joined the game' /tmp/mc/log.txt)
[ "$n" = 2 ] && stay=true || stay=false
# Connect-stage console lines must be visible on the UI-start path: dns path
# (literal IP here), the status-ping probe, and joined.
curl -s "http://127.0.0.1:8765/api/poll?bot=$ID&after=0" > ui-stages.json || true
stages=$(grep -q 'via literal IP' ui-stages.json && grep -q 'ping: server answered' ui-stages.json && grep -q '"msg":"joined"' ui-stages.json && echo true || echo false)
echo "{\"test\":\"ui-reconnect\",\"joined\":$j1,\"rejoined_after_kick\":$rej,\"stays_stopped_after_stop\":$stay,\"joins\":$n,\"console_stages\":$stages,\"ok\":$([ $j1 = true ] && [ $rej = true ] && [ $stay = true ] && [ $stages = true ] && echo true || echo false)}" | tee ui-reconnect.jsonl
grep -E "auto-reconnect|reconnecting" /tmp/rc.log | head -5
pkill -f azalea-spike || true
[ "$(jq -r .ok ui-reconnect.jsonl)" = true ]
