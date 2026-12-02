#!/usr/bin/env bash
# Own local BungeeCord inside the CI runner on 127.0.0.1:25577. Two server names (lobby, lifesteal) both point at the local Paper on 25565, so /server lifesteal exercises the real proxy server-switch path. No third-party servers.
set -e
# second backend (lifesteal) on 25566: a copy of the lobby Paper, so /server really switches (BungeeCord refuses a switch to the same address)
rm -rf /tmp/mc2 && mkdir -p /tmp/mc2 && cd /tmp/mc && cp -r $(ls | grep -v -e '^world' -e '^logs' -e in.fifo -e log.txt) /tmp/mc2/ 2>/dev/null || true
cd /tmp/mc2 && sed -i 's/^server-port=.*/server-port=25566/' server.properties && rm -f session.lock && (cd /tmp/mc2; setsid nohup java -Xmx1G -jar paper.jar --nogui > log.txt 2>&1 < /dev/null &)
for i in $(seq 90); do grep -q "Done (" /tmp/mc2/log.txt 2>/dev/null && break; sleep 2; done
grep -q "Done (" /tmp/mc2/log.txt || { echo "second Paper did not start"; tail -20 /tmp/mc2/log.txt; exit 1; }
mkdir -p /tmp/bc && cd /tmp/bc
curl -fsSL -o BungeeCord.jar https://github.com/SpigotMC/BungeeCord/releases/latest/download/BungeeCord.jar
cat > config.yml <<'P'
online_mode: false
ip_forward: false
listeners:
- query_port: 25577
  motd: local test
  priorities: [lobby]
  bind_local_address: true
  host: 127.0.0.1:25577
  max_players: 10
  tab_size: 60
  force_default_server: true
  ping_passthrough: false
servers:
  lobby:
    motd: lobby
    address: 127.0.0.1:25565
    restricted: false
  lifesteal:
    motd: lifesteal
    address: 127.0.0.1:25566
    restricted: false
permissions:
  default:
  - bungeecord.command.server
  - bungeecord.command.list
P
setsid nohup java -Xmx512M -jar BungeeCord.jar > log.txt 2>&1 < /dev/null &
for i in $(seq 40); do grep -q "Listening on" log.txt 2>/dev/null && { echo "BungeeCord is up"; head -5 log.txt; exit 0; }; sleep 2; done
echo "BungeeCord did not start"; tail -30 log.txt; exit 1
