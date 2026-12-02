#!/usr/bin/env bash
# Starts a plain offline Paper on 127.0.0.1:25565 in /tmp/mc with a console fifo at /tmp/mc/in.fifo. Own local server only.
set -e
V=${MC_VERSION:-1.21.4}
mkdir -p /tmp/mc && cd /tmp/mc
URL=$(curl -fsS "https://fill.papermc.io/v3/projects/paper/versions/$V/builds" | jq -r '[.[]|select(.channel=="STABLE")][0].downloads["server:default"].url')
curl -fsSL -o paper.jar "$URL"
echo "eula=true" > eula.txt
# generate the patched server jar first, so the test plugin can be compiled against it
java -Dpaperclip.patchonly=true -jar paper.jar >/dev/null 2>&1 || true
"$(dirname "$0")/build-plugin.sh" 2>/dev/null || "$GITHUB_WORKSPACE/scripts/ci/build-plugin.sh"
cat > server.properties <<P
online-mode=false
server-ip=${SERVER_IP:-127.0.0.1}
server-port=25565
spawn-protection=0
view-distance=4
simulation-distance=4
difficulty=easy
gamemode=survival
level-type=minecraft\:normal
enable-command-block=false
P
[ -n "$RP_URL" ] && printf 'resource-pack=%s\nresource-pack-sha1=%s\nrequire-resource-pack=true\nresource-pack-prompt=Use our resource pack\n' "$RP_URL" "$RP_SHA1" >> server.properties
rm -f in.fifo; mkfifo in.fifo
setsid nohup bash -c 'tail -f in.fifo | java -Xmx1G -jar paper.jar --nogui > log.txt 2>&1' >/dev/null 2>&1 &
for i in $(seq 120); do grep -q "Done (" log.txt 2>/dev/null && { echo "Paper $V is up"; exit 0; }; sleep 2; done
echo "Paper did not start"; tail -30 log.txt; exit 1
