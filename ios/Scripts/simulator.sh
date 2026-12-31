#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
report="$RUNNER_TEMP/verification"
mkdir -p "$report"
xcrun simctl list devices available --json > "$RUNNER_TEMP/simulators.json"
python3 Tests/fixture.py >"$report/web-fixture.log" 2>&1 &
server=$!
trap 'kill "$server" 2>/dev/null || true' EXIT
curl -fsS --retry 5 --retry-connrefused http://127.0.0.1:18421/start -o /dev/null

device_id() {
  python3 - "$RUNNER_TEMP/simulators.json" "$1" <<'PY'
import sys,json
devices=json.load(open(sys.argv[1]))["devices"]
kind=sys.argv[2]
candidates=[]
for runtime,items in devices.items():
    if ".iOS-" not in runtime:
        continue
    version=tuple(map(int,runtime.split(".iOS-")[1].split("-")))
    for d in items:
        if not d["isAvailable"] or not d["name"].startswith(kind):
            continue
        candidates.append((version,d["name"] in ("iPhone 17 Pro","iPad (A16)"), d["udid"]))
assert candidates, "No available "+kind+" simulator"
print(max(candidates)[2])
PY
}

suite() {
  local kind=$1 scenario=$2 device result status
  device="$(device_id "$kind")"
  result="$RUNNER_TEMP/$kind.xcresult"
  echo "$kind $device"
  xcrun simctl bootstatus "$device" -b
  xcrun simctl status_bar "$device" override --time "9:41" --batteryState charged --batteryLevel 100
  set +e
  xcodebuild test -project Vesper.xcodeproj -scheme Vesper -configuration Debug \
    -destination "id=$device" -destination-timeout 120 -parallel-testing-enabled NO \
    -derivedDataPath "$RUNNER_TEMP/SimulatorDerived" -resultBundlePath "$result" \
    -only-testing:"VesperUITests/VesperUITests/$scenario" \
    2>&1 | tee "$report/$kind-tests.log"
  status=$?
  set -e
  if [[ -d "$result" ]]; then
    xcrun xcresulttool export attachments --path "$result" --output-path "$report/$kind-screens" || echo "No attachment export"
  fi
  if [[ "$status" != 0 ]]; then
    xcrun simctl io "$device" screenshot "$report/$kind-failure.png" || echo "No active display"
    exit "$status"
  fi
  grep -E 'Executed [1-9][0-9]* tests?, with 0 failures|passed' "$report/$kind-tests.log" | tail -6
  data="$(xcrun simctl get_app_container "$device" app.vesper.browser.ios data)"
  python3 Scripts/verify_runtime.py "$data" "$kind"
  xcrun simctl shutdown "$device"
}

suite iPhone testBrowser
suite iPad testTabletLayout
