#!/usr/bin/env bash
set -euxo pipefail
cd "$(dirname "$0")"
SDK="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-/usr/local/lib/android/sdk}}"
BT="$(find "$SDK/build-tools" -maxdepth 1 -mindepth 1 -type d | sort -V | tail -1)"
PL="$(find "$SDK/platforms" -name android.jar | sort -V | tail -1)"
test -f "$PL"
VERSION_CODE=$(cat version-code.txt)
VERSION_NAME=$(cat version-name.txt)
[[ "$VERSION_CODE" =~ ^[0-9]+$ && "$VERSION_NAME" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
mkdir -p out gen classes dex app/src/main/res/raw
python3 make_tone.py
"$BT/aapt2" compile --dir app/src/main/res -o out/resources.zip
"$BT/aapt2" link -o out/unsigned.apk -I "$PL" --manifest app/src/main/AndroidManifest.xml --java gen --min-sdk-version 26 --target-sdk-version 34 --version-code "$VERSION_CODE" --version-name "$VERSION_NAME" out/resources.zip
javac -encoding UTF-8 -source 8 -target 8 -classpath "$PL" -d classes $(find app/src/main/java gen -name '*.java')
"$BT/d8" --lib "$PL" --min-api 26 --output dex $(find classes -name '*.class')
(cd dex && zip -q ../out/unsigned.apk classes.dex)
"$BT/zipalign" -f 4 out/unsigned.apk out/aligned.apk
set +x
if [[ -n "${CRJ_KEYSTORE_B64:-}" && -n "${CRJ_KEYSTORE_PASSWORD:-}" ]]; then
 printf '%s' "$CRJ_KEYSTORE_B64" | base64 -d > out/release.jks
 chmod 600 out/release.jks
 "$BT/apksigner" sign --ks out/release.jks --ks-key-alias crjornada --ks-pass env:CRJ_KEYSTORE_PASSWORD --key-pass env:CRJ_KEYSTORE_PASSWORD --out out/CR-Jornada-Entregador.apk out/aligned.apk
 rm -f out/release.jks
 python3 -c 'import hashlib,json; p="out/CR-Jornada-Entregador.apk"; print(json.dumps(dict(package="com.crjornada.entregador",version_code=int(open("version-code.txt").read().strip()),version_name=open("version-name.txt").read().strip(),sha256=hashlib.sha256(open(p,"rb").read()).hexdigest())))' > out/android-update.json
else
 keytool -genkeypair -keystore out/pilot.jks -storepass android -keypass android -alias pilot -dname "CN=CR Jornada Android Pilot" -keyalg RSA -keysize 2048 -validity 3650
 "$BT/apksigner" sign --ks out/pilot.jks --ks-pass pass:android --key-pass pass:android --out out/CR-Jornada-Entregador.apk out/aligned.apk
 rm -f out/pilot.jks
fi
"$BT/apksigner" verify --verbose out/CR-Jornada-Entregador.apk
