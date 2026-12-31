#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
out="$RUNNER_TEMP/device"
report="$RUNNER_TEMP/verification"
archive="$RUNNER_TEMP/Vesper.xcarchive"
mkdir -p "$out" "$report"
xcodebuild archive -project Vesper.xcodeproj -scheme Vesper -configuration Release \
  -destination 'generic/platform=iOS' -sdk iphoneos -archivePath "$archive" \
  -derivedDataPath "$RUNNER_TEMP/DeviceDerived" -resultBundlePath "$RUNNER_TEMP/Build.xcresult" \
  CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY="" \
  2>&1 | tee "$report/archive.log"
app="$archive/Products/Applications/Vesper.app"
test -x "$app/Vesper"
test -d "$archive/dSYMs/Vesper.app.dSYM"
ditto -c -k --keepParent "$archive/dSYMs/Vesper.app.dSYM" "$report/Vesper.dSYM.zip"
staging="$(mktemp -d "$RUNNER_TEMP/Payload.XXXXXX")"
mkdir -p "$staging/Payload"
ditto "$app" "$staging/Payload/Vesper.app"
name="Vesper-iOS-0.1.0-unsigned.ipa"
(cd "$staging" && zip -q -r -y "$out/$name" Payload)
python3 Scripts/verify_device.py "$archive" "$out/$name" "$report"
(cd "$out" && shasum -a 256 "$name" | tee "$name.sha256")
