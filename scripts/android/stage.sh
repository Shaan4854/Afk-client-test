#!/usr/bin/env bash
# Stages the Node project for the APK: our JS + production deps (no canvas / 3D viewer, no native addons) zipped into assets.
set -e
cd "$(dirname "$0")/../.."
OUT=android/build/nodejs-project; rm -rf $OUT; mkdir -p $OUT
cp -r src public community-macros manager.js android-main.js $OUT/ 2>/dev/null || true
rm -f $OUT/src/viewer-server.js
jq '{name:"afk-android",version:.version,private:true,dependencies:(.dependencies|del(.canvas)|del(."prismarine-viewer"))}' package.json > $OUT/package.json
(cd $OUT && npm install --omit=dev --ignore-scripts --no-audit --no-fund 2>&1 | tail -2)
# viewer stub: the 3D view is not built for Android
cat > $OUT/src/viewer.js <<'JS'
module.exports = { attach() {}, freecam() { throw new Error('3D view is not available in the Android app'); } };
JS
MD=$OUT/node_modules/minecraft-data/minecraft-data/data
# Bedrock data is not used (Java only); minecraft-data shares files across old versions, so the pc versions stay
for d in $MD/bedrock/*; do [ "$(basename $d)" = common ] || rm -rf "$d"; done
find $OUT/node_modules/sql.js/dist -type f ! -name 'sql-wasm.js' ! -name 'sql-wasm.wasm' -delete
rm -rf $OUT/node_modules/.cache $OUT/data/*.db $OUT/data/admin-token $OUT/data/secret.key
find $OUT -name "*.md" -type f -delete
mkdir -p android/app/src/main/assets
(cd $OUT && zip -qr ../../app/src/main/assets/nodejs-project.zip .)
ls -la android/app/src/main/assets/nodejs-project.zip; du -sh $OUT
