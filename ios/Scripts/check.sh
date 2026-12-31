#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
swiftc -swift-version 5 -parse-as-library Vesper/Core/{Address,Library}.swift Tests/CoreChecks.swift -o "$tmp/core"
"$tmp/core"
swiftc -swift-version 5 -parse-as-library Vesper/Core/CrashAtlasLocalRecorder.swift Tests/RecorderChecks.swift -o "$tmp/recorder"
"$tmp/recorder"
if [[ "$(uname -s)" == Darwin ]]; then
  xcrun --sdk iphoneos swiftc -swift-version 5 -target arm64-apple-ios17.0 \
    -sdk "$(xcrun --sdk iphoneos --show-sdk-path)" -typecheck Vesper/Core/CrashAtlasLocalRecorder.swift
fi
python3 - <<'PY'
import json, plistlib
from pathlib import Path
info=plistlib.loads(Path("Info.plist").read_bytes())
assert info["UIFileSharingEnabled"] is True and info["LSSupportsOpeningDocumentsInPlace"] is True
for path in Path("Vesper/Resources").rglob("Contents.json"):
    entry=json.loads(path.read_text())
    for image in entry.get('images',[]):
        assert (path.parent/image["filename"]).is_file(), path
print("PASS  Files access and catalog resources")
PY
