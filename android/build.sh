#!/usr/bin/env bash
set -euxo pipefail
cd "$(dirname "$0")"
SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-/usr/local/lib/android/sdk}}"
BT="$(find "$SDK/build-tools" -maxdepth 1 -mindepth 1 -type d | sort -V | tail -1)"
PL="$(find "$SDK/platforms" -name android.jar | sort -V | tail -1)"
test -f "$PL"
mkdir -p out gen classes dex app/src/main/res/raw
python3 make_tone.py
"$BT/aapt2" compile --dir app/src/main/res -o out/resources.zip
"$BT/aapt2" link -o out/unsigned.apk -I "$PL" --manifest app/src/main/AndroidManifest.xml --java gen --min-sdk-version 26 --target-sdk-version 34 --version-code 4 --version-name 1.0.3 out/resources.zip
javac -encoding UTF-8 -source 8 -target 8 -classpath "$PL" -d classes $(find app/src/main/java gen -name '*.java')
"$BT/d8" --lib "$PL" --min-api 26 --output dex $(find classes -name '*.class')
(cd dex && zip -q ../out/unsigned.apk classes.dex)
"$BT/zipalign" -f 4 out/unsigned.apk out/aligned.apk
keytool -genkeypair -keystore out/pilot.jks -storepass android -keypass android -alias pilot -dname "CN=CR Jornada Android Pilot" -keyalg RSA -keysize 2048 -validity 3650
"$BT/apksigner" sign --ks out/pilot.jks --ks-pass pass:android --key-pass pass:android --out out/CR-Jornada-Entregador.apk out/aligned.apk
"$BT/apksigner" verify --verbose out/CR-Jornada-Entregador.apk
