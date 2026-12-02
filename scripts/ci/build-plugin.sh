#!/usr/bin/env bash
# Builds the test-only plugin (testplugin/) against the Paper server jar and drops it in /tmp/mc/plugins. JAVAC/JAR default to the JDK on PATH.
set -e
JAVAC=${JAVAC:-javac}; JARBIN=${JARBIN:-jar}
cd "$(dirname "$0")/../../testplugin"
PAPER=$(ls /tmp/mc/versions/*/paper-*.jar | head -1)
CP="$PAPER:$(find /tmp/mc/libraries -name '*.jar' | tr '\n' ':')"
rm -rf /tmp/pl && mkdir -p /tmp/pl && $JAVAC -nowarn -cp "$CP" -d /tmp/pl src/afktest/*.java && cp plugin.yml /tmp/pl/
mkdir -p /tmp/mc/plugins && (cd /tmp/pl && $JARBIN cf /tmp/mc/plugins/AfkTestKit.jar .)
echo "plugin built"
