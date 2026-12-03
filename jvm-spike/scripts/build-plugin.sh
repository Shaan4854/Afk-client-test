#!/usr/bin/env bash
# Builds the test-only AfkTestKit plugin (copied unchanged from the Node track's testplugin/) against the Paper jar already unpacked in /tmp/mc. Own local server only.
set -e
cd "$(dirname "$0")/../testplugin"
PAPER=$(ls /tmp/mc/versions/*/paper-*.jar | head -1)
CP="$PAPER:$(find /tmp/mc/libraries -name '*.jar' | tr '\n' ':')"
rm -rf /tmp/pl && mkdir -p /tmp/pl && javac -nowarn -cp "$CP" -d /tmp/pl src/afktest/*.java && cp plugin.yml /tmp/pl/
mkdir -p /tmp/mc/plugins && (cd /tmp/pl && jar cf /tmp/mc/plugins/AfkTestKit.jar .)
echo "plugin built"
