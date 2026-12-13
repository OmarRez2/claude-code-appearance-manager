#!/bin/sh
# Build the macOS app bundle and DMG (run on macOS with Xcode command line tools).
#   installer/macos/build.sh <arm64|x64>
# Signing is ad-hoc only (no Apple Developer ID, no notarization). Gatekeeper therefore blocks the first
# launch of a downloaded copy until the user approves it in System Settings > Privacy & Security.
set -eu
arch="$1"
case "$arch" in arm64) swift_arch=arm64 ;; x64) swift_arch=x86_64 ;; *) echo "arch must be arm64 or x64" >&2; exit 2 ;; esac
root="$(cd "$(dirname "$0")/../.." && pwd)"
version="$(node -p "require('$root/package.json').version")"
name="Claude Code Appearance Manager"
out="$root/dist"
work="$out/macos-$arch"
app="$work/$name.app"
rm -rf "$work"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
python3 "$root/tools/build.py" stage --target "darwin-$arch" --kind macos-app --out "$app/Contents/Resources/app" ${REQUIRE_SIGNATURE:+--require-signature}
sed "s/@VERSION@/$version/g" "$root/installer/macos/Info.plist" > "$app/Contents/Info.plist"
swiftc -O -target "$swift_arch-apple-macos13.5" -o "$app/Contents/MacOS/$name" "$root/installer/macos/main.swift"
iconset="$work/AppIcon.iconset"
mkdir -p "$iconset"
for size in 16 32 128 256 512; do
  sips -z $size $size "$root/public/icon.png" --out "$iconset/icon_${size}x${size}.png" >/dev/null
  double=$((size * 2))
  sips -z $double $double "$root/public/icon.png" --out "$iconset/icon_${size}x${size}@2x.png" >/dev/null
done
iconutil -c icns "$iconset" -o "$app/Contents/Resources/AppIcon.icns"
rm -rf "$iconset"
# The bundled node keeps the Node.js project's own signature; only the app bundle is signed (ad hoc).
codesign --force --sign - --timestamp=none "$app"
codesign --verify --strict --verbose=2 "$app"
dmg_root="$work/dmg"
mkdir -p "$dmg_root"
cp -R "$app" "$dmg_root/"
ln -s /Applications "$dmg_root/Applications"
dmg="$out/claude-code-appearance-manager-$version-macos-$arch.dmg"
rm -f "$dmg"
# A newly copied app can be briefly busy on hosted runners. Retry only that error.
attempt=1
while ! LC_ALL=C hdiutil create -volname "$name" -srcfolder "$dmg_root" -fs HFS+ -format UDZO -ov "$dmg" >"$work/hdiutil.log" 2>&1; do
  cat "$work/hdiutil.log" >&2
  if [ "$attempt" -ge 4 ] || ! grep -q "Resource busy" "$work/hdiutil.log"; then exit 1; fi
  sleep "$((attempt * 5))"
  attempt=$((attempt + 1))
done
rm -rf "$dmg_root"
echo "$dmg"
