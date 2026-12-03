# Shared helpers. API is the engine's local web API (desktop: process on 127.0.0.1:8765, emulator: adb-forwarded).
API=${API:-http://127.0.0.1:8765}
api() { curl -s -m 20 -X "$1" "$API$2" -H 'Content-Type: application/json' ${3:+-d "$3"}; }
joined_in() { grep -c "$2 joined the game" "$1" 2>/dev/null || true; }
# wait_for SECONDS 'shell test'
wait_for() { local t0=$(date +%s); while [ $(( $(date +%s) - t0 )) -lt "$1" ]; do eval "$2" && return 0; sleep 2; done; return 1; }
state_of() { api GET /api/bots | jq -r --arg n "$1" '[.[]|select(.name==$n)][0]|"\(.state) joined=\(.status.joined) needs=\(.status.needsHuman)"'; }
is_joined() { api GET /api/bots | jq -e --arg n "$1" '[.[]|select(.name==$n and .status.joined==true)]|length==1' >/dev/null; }
