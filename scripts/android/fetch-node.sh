#!/usr/bin/env bash
# Downloads the nodejs-mobile Android runtime (Node 18.20.4) used to link and run the app.
set -e
cd "$(dirname "$0")/../../android/app/src/main"
curl -fsSL -o /tmp/nodemobile.zip https://github.com/nodejs-mobile/nodejs-mobile/releases/download/v18.20.4/nodejs-mobile-v18.20.4-android.zip
rm -rf nodemobile jniLibs; mkdir -p nodemobile
unzip -q /tmp/nodemobile.zip -d nodemobile
for abi in x86_64 arm64-v8a armeabi-v7a; do mkdir -p jniLibs/$abi; cp nodemobile/bin/$abi/libnode.so jniLibs/$abi/; done
ls nodemobile nodemobile/include/node | head -5
