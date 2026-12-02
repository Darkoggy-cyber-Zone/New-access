#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ANDROID_DIR="$ROOT_DIR/android"
ARTIFACT_DIR="$ROOT_DIR/artifacts/apk"
OUTPUT_APK="$ARTIFACT_DIR/nexus-remote-release.apk"
MANIFEST_JSON="$ARTIFACT_DIR/apk-manifest.json"
KEYSTORE_PATH="${NEXUS_KEYSTORE_PATH:-$ANDROID_DIR/nexus-release.jks}"
KEY_ALIAS="${NEXUS_KEY_ALIAS:-nexus_remote}"

mkdir -p "$ARTIFACT_DIR"

if ! command -v java >/dev/null 2>&1; then
  echo "Error: JDK 17+ is required to compile the Android APK."
  exit 1
fi

if [ ! -f "$KEYSTORE_PATH" ]; then
  echo "Generating release signing keystore at $KEYSTORE_PATH..."
  keytool -genkeypair -v \
    -keystore "$KEYSTORE_PATH" \
    -alias "$KEY_ALIAS" \
    -keyalg RSA \
    -keysize 2048 \
    -validity 10000 \
    -storepass "${NEXUS_KEYSTORE_PASS:-nexus_change_me}" \
    -keypass "${NEXUS_KEY_PASS:-nexus_change_me}" \
    -dname "CN=NEXUS REMOTE, OU=Mobile, O=NexusRemote, L=Unknown, S=Unknown, C=US"
fi

pushd "$ANDROID_DIR" >/dev/null
if [ -x "./gradlew" ]; then
  ./gradlew assembleRelease
elif command -v gradle >/dev/null 2>&1; then
  gradle assembleRelease
else
  echo "Error: gradle or ./gradlew not found. Open /android in Android Studio to generate wrapper."
  exit 1
fi
popd >/dev/null

UNSIGNED_APK="$ANDROID_DIR/app/build/outputs/apk/release/app-release-unsigned.apk"
RELEASE_APK="$ANDROID_DIR/app/build/outputs/apk/release/app-release.apk"

if [ -f "$RELEASE_APK" ]; then
  cp "$RELEASE_APK" "$OUTPUT_APK"
elif [ -f "$UNSIGNED_APK" ]; then
  if command -v apksigner >/dev/null 2>&1; then
    apksigner sign \
      --ks "$KEYSTORE_PATH" \
      --ks-key-alias "$KEY_ALIAS" \
      --ks-pass "pass:${NEXUS_KEYSTORE_PASS:-nexus_change_me}" \
      --key-pass "pass:${NEXUS_KEY_PASS:-nexus_change_me}" \
      --out "$OUTPUT_APK" \
      "$UNSIGNED_APK"
  else
    echo "Error: apksigner not found on PATH."
    exit 1
  fi
else
  echo "Error: Built APK not found under app/build/outputs/apk/release/."
  exit 1
fi

SHA256="$(sha256sum "$OUTPUT_APK" | awk '{print $1}')"
cat > "$MANIFEST_JSON" <<EOF
{
  "versionName": "1.0.0",
  "versionCode": 1,
  "signed": true,
  "sha256": "$SHA256",
  "builtAt": "$(date -u +"%Y-%m-%dT%H:%M:%SZ")"
}
EOF

echo "Signed APK ready: $OUTPUT_APK"
echo "SHA-256: $SHA256"
