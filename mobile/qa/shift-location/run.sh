#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
out="$RUNNER_TEMP/shift-proof"
app="$RUNNER_TEMP/DerivedData/Build/Products/Release-iphonesimulator/TLink.app"
bundle=au.com.australianenergyassessments.field
mkdir -p "$out"
[[ "$EXPO_PUBLIC_API_BASE_URL" == http://localhost:39172 ]]
LC_ALL=C grep -aFq http://localhost:39172 "$app/main.jsbundle"
/usr/libexec/PlistBuddy -c 'Print :UIBackgroundModes' "$app/Info.plist" | grep -qw location
[[ "$(/usr/libexec/PlistBuddy -c 'Print :EXUpdatesEnabled' "$app/Expo.plist")" == false ]]

id=$(xcrun simctl create TLink-Shift com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro)
capture() { xcrun simctl io "$id" screenshot "$out/$1.png"; }
observe() { curl -fsS --max-time 3 http://127.0.0.1:39172/observe; }
cleanup() {
  if [[ $? != 0 ]]; then
    capture failed || true
    observe > "$out/failed.json" || true
  fi
  if [[ -n "${pid:-}" ]]; then kill "$pid" || true; fi
  xcrun simctl shutdown "$id" || true
  xcrun simctl delete "$id"
}
trap cleanup EXIT
flow() {
  echo "iPhone step: $1"
  "$RUNNER_TEMP/maestro/bin/maestro" --device "$id" test --test-output-dir "$RUNNER_TEMP/maestro-$1" "$1.yaml"
}

defaults write com.apple.iphonesimulator ConnectHardwareKeyboard -bool NO
xcrun simctl boot "$id"
xcrun simctl bootstatus "$id" -b
for key in DidShowContinuousPathIntroduction KeyboardDidShowProductivityTutorial DidShowGestureKeyboardIntroduction UIKeyboardDidShowInternationalInfoIntroduction; do
  xcrun simctl spawn "$id" defaults write com.apple.keyboard.preferences "$key" 1
done
xcrun simctl spawn "$id" defaults write com.apple.keyboard.preferences KeyboardAutocorrection 0
xcrun simctl spawn "$id" defaults write com.apple.keyboard.preferences KeyboardPrediction 0
xcrun simctl install "$id" "$app"
node fixture.mjs &
pid=$!
curl --retry 5 --retry-connrefused --retry-delay 1 -fsS http://127.0.0.1:39172/observe
kill -0 "$pid"
xcrun simctl location "$id" set 37.331,-122.031
flow login
capture 01-disclosure
flow start
capture 02-sharing
flow lock
sleep 3
capture 03-lock-before
curl -fsS --max-time 3 -X POST http://127.0.0.1:39172/arm
# Exceed the app's 30-second throttle before injecting simulated movement.
sleep 32
for position in 37.361,-122.051 37.362,-122.052 37.360,-122.050; do
  xcrun simctl location "$id" set "$position"
  sleep 5
  if observe | grep -q '"background":true'; then break; fi
done
capture 04-lock-after
observe > "$out/pre-resume.json"
flow home
xcrun simctl launch "$id" "$bundle" >/dev/null
flow stop
capture 05-stopped
sleep 32
xcrun simctl location "$id" set 37.410,-122.156
sleep 8
observe > "$out/final.json"
node check.mjs "$out"
