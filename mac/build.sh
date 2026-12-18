#!/bin/zsh
# Builds Claw.app (menu bar app) into ~/Applications (outside iCloud). Usage: ./mac/build.sh
# Set CLAW_APP=/some/other/Claw.app to build somewhere else (e.g. to test without replacing your installed app).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
APP="${CLAW_APP:-$HOME/Applications/Claw.app}"  # outside iCloud-synced folders, so codesign works
NODE="$(command -v node || echo /opt/homebrew/bin/node)"

rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
xcrun swiftc -O -swift-version 5 -target "$(uname -m)-apple-macos13.0" \
  -o "$APP/Contents/MacOS/Claw" "$HERE/ClawApp.swift" \
  -framework Cocoa -framework WebKit -framework Speech -framework AVFoundation -framework Carbon

cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>Claw</string>
  <key>CFBundleDisplayName</key><string>Claw</string>
  <key>CFBundleIdentifier</key><string>top.istejas.claw</string>
  <key>CFBundleExecutable</key><string>Claw</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>LSUIElement</key><true/>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSCameraUsageDescription</key><string>Claw follows your hands through the camera, and Look answers questions about what it sees.</string>
  <key>NSMicrophoneUsageDescription</key><string>Claw listens for “Claw, …” so you can talk to it.</string>
  <key>NSSpeechRecognitionUsageDescription</key><string>Claw turns what you say into commands, on this Mac when possible.</string>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
  <key>ClawRoot</key><string>$ROOT</string>
  <key>ClawNode</key><string>$NODE</string>
</dict></plist>
PLIST

xattr -cr "$APP"
codesign --force --sign - "$APP" >/dev/null
echo "Built $APP"
