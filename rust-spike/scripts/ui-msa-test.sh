#!/usr/bin/env bash
# UI-added Microsoft-login bot: the device-code prompt must surface in the web
# UI state (the banner's data source) and in the console, and Stop must cancel
# the wait. The code is never entered, so no Microsoft login happens and no
# account is used or created.
set -u
BIN=${1:-rust-spike/target/release/azalea-spike}
export HOME=$(mktemp -d)
WEBUI=1 WEBUI_PORT=8765 "$BIN" 0 127.0.0.1 > /tmp/uimsa.log 2>&1 &
sleep 8
curl -s -X POST http://127.0.0.1:8765/api/bots -H 'Content-Type: application/json' -d '{"username":"ci-nobody@example.invalid","host":"127.0.0.1","port":25565,"auth":"microsoft"}' > /tmp/uimsa-add.json
cat /tmp/uimsa-add.json; echo
code=""; uri=""; st=""
for i in $(seq 1 30); do
  st=$(curl -s http://127.0.0.1:8765/api/bots)
  code=$(echo "$st" | jq -r '.[0].status.msa.code // empty')
  uri=$(echo "$st" | jq -r '.[0].status.msa.uri // empty')
  [ -n "$code" ] && break
  sleep 2
done
echo "code=$code uri=$uri"
shown=false
echo "$code" | grep -qE '^[A-Z0-9-]{6,13}$' && echo "$uri" | grep -q 'microsoft\.com/link' && shown=true
curl -s "http://127.0.0.1:8765/api/poll?bot=0&after=0" > /tmp/uimsa-poll.json || true
cline=false; grep -q 'msa: open https://www.microsoft.com/link' /tmp/uimsa-poll.json && cline=true
curl -s -X POST http://127.0.0.1:8765/api/bots/0/stop -H 'Content-Type: application/json' -d '{}' > /dev/null
sleep 3
st2=$(curl -s http://127.0.0.1:8765/api/bots)
cleared=$(echo "$st2" | jq -r '.[0].status.msa.code // empty')
cancel=false; [ -z "$cleared" ] && cancel=true
pkill -f azalea-spike || true
ok=false; [ $shown = true ] && [ $cline = true ] && [ $cancel = true ] && ok=true
echo "{\"test\":\"ui-msa-device-code\",\"prompt_in_state\":$shown,\"console_line\":$cline,\"stop_cancels\":$cancel,\"ok\":$ok}" | tee ui-msa.jsonl
[ "$ok" = true ]
