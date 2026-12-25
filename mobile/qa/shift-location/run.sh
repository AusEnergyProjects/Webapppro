#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
out="$RUNNER_TEMP/shift-proof"
app="$RUNNER_TEMP/TLink.app"
bundle=au.com.australianenergyassessments.field
mkdir -p "$out"
[[ "$EXPO_PUBLIC_API_BASE_URL" == http://localhost:39172 ]]
LC_ALL=C grep -aFq http://localhost:39172 "$app/main.jsbundle"
/usr/libexec/PlistBuddy -c 'Print :UIBackgroundModes' "$app/Info.plist" | grep -qw location
[[ "$(/usr/libexec/PlistBuddy -c 'Print :EXUpdatesEnabled' "$app/Expo.plist")" == false ]]

# Use the standard model. The Pro lock screen can keep the clock lit during the screen-off test.
id=$(xcrun simctl create TLink-Shift com.apple.CoreSimulator.SimDeviceType.iPhone-16)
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

# Compile before boot so the simulator and Xcode do not initialise under simultaneous build load.
xcodebuild build-for-testing -project Shift.xcodeproj -scheme ShiftUITests \
  -destination "platform=iOS Simulator,id=$id" -destination-timeout 180 \
  -derivedDataPath "$RUNNER_TEMP/ShiftTests" -parallel-testing-enabled NO

defaults write com.apple.iphonesimulator ConnectHardwareKeyboard -bool NO
xcrun simctl boot "$id"
xcrun simctl bootstatus "$id" -b
for key in DidShowContinuousPathIntroduction KeyboardDidShowProductivityTutorial DidShowGestureKeyboardIntroduction UIKeyboardDidShowInternationalInfoIntroduction; do
  xcrun simctl spawn "$id" defaults write com.apple.keyboard.preferences "$key" 1
done
xcrun simctl spawn "$id" defaults write com.apple.keyboard.preferences KeyboardAutocorrection 0
xcrun simctl spawn "$id" defaults write com.apple.keyboard.preferences KeyboardPrediction 0
xcrun simctl install "$id" "$app"
xcrun simctl privacy "$id" grant location-always "$bundle"
node fixture.mjs "$id" "$out" &
pid=$!
curl --retry 5 --retry-connrefused --retry-delay 1 -fsS http://127.0.0.1:39172/observe
kill -0 "$pid"
xcrun simctl location "$id" set 37.331,-122.031
echo "Starting one native UI test on the prepared iPhone"
xcodebuild test-without-building -project Shift.xcodeproj -scheme ShiftUITests \
  -destination "platform=iOS Simulator,id=$id" -destination-timeout 180 \
  -derivedDataPath "$RUNNER_TEMP/ShiftTests" -parallel-testing-enabled NO \
  -only-testing:ShiftUITests/ShiftUITests/testLockedShift
node check.mjs "$out"
