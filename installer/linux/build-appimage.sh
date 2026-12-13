#!/bin/sh
# Build the AppImage on Linux:  installer/linux/build-appimage.sh <x64|arm64>
# Tools are pinned by SHA-256. The static type2 runtime needs no libfuse2 on the user's system.
set -eu
arch="$1"
case "$arch" in
  x64)   tarch=x86_64
         tool_sha=ed4ce84f0d9caff66f50bcca6ff6f35aae54ce8135408b3fa33abfc3cb384eb0
         runtime_sha=2fca8b443c92510f1483a883f60061ad09b46b978b2631c807cd873a47ec260d ;;
  arm64) tarch=aarch64
         tool_sha=f0837e7448a0c1e4e650a93bb3e85802546e60654ef287576f46c71c126a9158
         runtime_sha=00cbdfcf917cc6c0ff6d3347d59e0ca1f7f45a6df1a428a0d6d8a78664d87444 ;;
  *) echo "arch must be x64 or arm64" >&2; exit 2 ;;
esac
root="$(cd "$(dirname "$0")/../.." && pwd)"
version="$(node -p "require('$root/package.json').version")"
cache="$root/dist/.cache/appimage"
mkdir -p "$cache"
fetch() { # url file sha
  if [ ! -f "$cache/$2" ]; then
    curl -fsSL --proto '=https' -o "$cache/$2.part" "$1"
    mv "$cache/$2.part" "$cache/$2"
  fi
  echo "$3  $cache/$2" | sha256sum -c - >/dev/null || { echo "checksum mismatch: $2" >&2; rm -f "$cache/$2"; exit 1; }
}
fetch "https://github.com/AppImage/appimagetool/releases/download/1.9.1/appimagetool-$tarch.AppImage" "appimagetool-1.9.1-$tarch" "$tool_sha"
fetch "https://github.com/AppImage/type2-runtime/releases/download/20251108/runtime-$tarch" "runtime-20251108-$tarch" "$runtime_sha"
chmod +x "$cache/appimagetool-1.9.1-$tarch"
appdir="$root/dist/AppDir-$arch"
python3 "$root/tools/build.py" appdir --target "linux-$arch" --out "$appdir" ${REQUIRE_SIGNATURE:+--require-signature}
out="$root/dist/claude-code-appearance-manager-$version-linux-$tarch.AppImage"
# Extract-and-run avoids needing FUSE on the build machine itself.
ARCH="$tarch" APPIMAGE_EXTRACT_AND_RUN=1 "$cache/appimagetool-1.9.1-$tarch" --no-appstream \
  --runtime-file "$cache/runtime-20251108-$tarch" "$appdir" "$out"
chmod 755 "$out"
echo "$out"
