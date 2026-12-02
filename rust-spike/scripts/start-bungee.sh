#!/usr/bin/env bash
# Own local BungeeCord + 2 Paper 1.21.4 backends (lobby :25601, two :25602), proxy on :25577.
# Offline mode everywhere, bungeecord forwarding on. For the server-switch test only.
set -e
B=${B:-/tmp/bg}
V=${MC_VERSION:-1.21.4}
mkdir -p $B/lobby $B/two $B/proxy
cd $B
URL=$(curl -fsS "https://fill.papermc.io/v3/projects/paper/versions/$V/builds" | jq -r '[.[]|select(.channel=="STABLE")][0].downloads["server:default"].url')
curl -fsSL -o paper.jar "$URL"
curl -fsSL -o proxy/BungeeCord.jar "https://ci.md-5.net/job/BungeeCord/lastSuccessfulBuild/artifact/bootstrap/target/BungeeCord.jar"
for s in lobby:25601 two:25602; do
  n=${s%%:*}; p=${s##*:}
  cp paper.jar $n/paper.jar
  echo "eula=true" > $n/eula.txt
  printf 'online-mode=false\nserver-ip=127.0.0.1\nserver-port=%s\nview-distance=4\nsimulation-distance=4\nspawn-protection=0\n' $p > $n/server.properties
  printf 'settings:\n  bungeecord: true\n' > $n/spigot.yml
  mkdir -p $n/config
  printf 'proxies:\n  bungee-cord:\n    online-mode: false\n' > $n/config/paper-global.yml
  (cd $n && setsid nohup java -Xmx768M -jar paper.jar --nogui > log.txt 2>&1 < /dev/null &)
done
cat > proxy/config.yml <<'Y'
listeners:
- query_port: 25577
  motd: afk-test
  tab_list: GLOBAL_PING
  query_enabled: false
  proxy_protocol: false
  forced_hosts: {}
  ping_passthrough: false
  priorities:
  - lobby
  bind_local_address: true
  host: 127.0.0.1:25577
  max_players: 100
  tab_size: 60
  force_default_server: false
servers:
  lobby:
    motd: lobby
    address: 127.0.0.1:25601
    restricted: false
  two:
    motd: two
    address: 127.0.0.1:25602
    restricted: false
online_mode: false
ip_forward: true
player_limit: -1
Y
for i in $(seq 90); do
  grep -q "Done (" lobby/log.txt 2>/dev/null && grep -q "Done (" two/log.txt 2>/dev/null && break; sleep 2
done
tail -n 3 lobby/log.txt two/log.txt
(cd proxy && setsid nohup java -Xmx256M -jar BungeeCord.jar > log.txt 2>&1 < /dev/null &)
for i in $(seq 40); do grep -q "Listening on" proxy/log.txt 2>/dev/null && break; sleep 1; done
tail -n 5 proxy/log.txt
echo "bungee network up"
