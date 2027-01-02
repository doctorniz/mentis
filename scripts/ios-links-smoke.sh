#!/bin/bash
# Opens links in the iOS app on a booted simulator and reads the inbox they are
# kept in (docs/IOS.md, Links and the inbox).
#
#   scripts/ios-links-smoke.sh <device udid, or "booted"> <path to Mentis.app>
#
# No vault is open in a fresh install, so nothing takes the entries and they can
# be read from the app group's folder. Runs twice: on the app as built, and on a
# copy that declares the scene lifecycle, where iOS hands over the link that
# starts the app another way (apps built with Xcode 27 always use it).
# The app's data on that simulator is erased.
set -euo pipefail

DEVICE=$1
APP=$2
ID=ink.mentis.app
GROUP=group.ink.mentis.app
LAUNCH='mentis://launch/journal'
CALLBACK='mentis://auth/dropbox?code=smoke%2F1&state=s'
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

entries() {
  local inbox
  inbox="$(xcrun simctl get_app_container "$DEVICE" "$ID" "$GROUP")/inbox"
  for f in "$inbox"/*.json; do
    if [ -f "$f" ]; then cat "$f"; echo; fi
  done
}

# expect <what is being checked> <number of entries>
expect() {
  local found=0
  for _ in $(seq 30); do
    found=$(entries | grep -c . || true)
    if [ "$found" = "$2" ]; then echo "ok: $1"; return; fi
    sleep 1
  done
  echo "::error::$1: expected $2 entries, found $found"
  entries
  xcrun simctl io "$DEVICE" screenshot ios-links-failure.png || true
  exit 1
}

running() {
  # The app itself, not its widget. Not grep -q: it stops reading at the match, and
  # the list then fails.
  xcrun simctl spawn "$DEVICE" launchctl list | grep "UIKitApplication:$ID\[" > /dev/null ||
    { echo "::error::the app is not running: $1"; exit 1; }
}

check() {
  echo "== $1"
  xcrun simctl terminate "$DEVICE" "$ID" 2> /dev/null || true
  xcrun simctl uninstall "$DEVICE" "$ID"
  xcrun simctl install "$DEVICE" "$2"
  # Without this, iOS asks "Open in Mentis?" and waits.
  xcrun simctl spawn "$DEVICE" defaults write com.apple.launchservices.schemeapproval \
    'com.apple.CoreSimulator.CoreSimulatorBridge-->mentis' -string "$ID"

  xcrun simctl openurl "$DEVICE" "$LAUNCH"
  expect "the link that started the app is kept" 1
  xcrun simctl openurl "$DEVICE" "$CALLBACK"
  expect "a link opened while it runs is kept too" 2
  xcrun simctl openurl "$DEVICE" 'mentis://launch/settings'
  sleep 3
  expect "a link the app does not know is ignored" 2
  running "after opening links"

  xcrun simctl terminate "$DEVICE" "$ID"
  xcrun simctl launch "$DEVICE" "$ID" > /dev/null
  sleep 5
  expect "both are still there after a restart" 2
  running "after a restart"

  python3 - "$LAUNCH" "$CALLBACK" "$(entries)" << 'EOF'
import json, sys
launch, callback, found = sys.argv[1:]
found = [json.loads(line) for line in found.splitlines()]
want = [
    {"type": "launch", "target": launch.rsplit("/", 1)[1]},
    {"type": "oauth-callback", "url": callback},
]
sys.exit(None if found == want else f"::error::wrong entries: {found}")
EOF
  echo "ok: in order, the sign-in link unchanged"
}

check "as built" "$APP"

SCENES="$WORK/$(basename "$APP")"
cp -R "$APP" "$SCENES"
if /usr/libexec/PlistBuddy -c 'Print :UIApplicationSceneManifest' "$APP/Info.plist" > /dev/null 2>&1; then
  echo "== the app already declares the scene lifecycle"
else
  /usr/libexec/PlistBuddy \
    -c 'Add :UIApplicationSceneManifest dict' \
    -c 'Add :UIApplicationSceneManifest:UIApplicationSupportsMultipleScenes bool false' \
    "$SCENES/Info.plist"
  codesign --force --sign - --preserve-metadata=entitlements "$SCENES"
  check "scene lifecycle" "$SCENES"
fi
