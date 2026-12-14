#!/usr/bin/env bash
# Builds the portable Linux package: a single directory with the release
# binary, a desktop entry and the licence, archived as a .tar.gz.
#
# Usage:
#   bash scripts/package-portable-linux.sh [version] [binary] [output-dir]
#
# libmpv and WebKitGTK are system libraries, so the archive is portable
# between distributions that provide them; it is not self-contained. The
# AppImage is the single-file option.

set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
version=${1:-$(node -p "require('$root/package.json').version")}
binary=${2:-"$root/src-tauri/target/release/video-screenshot"}
out=${3:-"$root/dist/artifacts"}

if [[ ! -x "$binary" ]]; then
  echo "release binary not found at $binary; run the Tauri build first." >&2
  exit 1
fi

name="VideoScreenshot_${version}_x64_linux_portable"
stage="$out/$name"
archive="$out/$name.tar.gz"

rm -rf "$stage" "$archive"
mkdir -p "$stage"

install -m 755 "$binary" "$stage/video-screenshot"
install -m 644 "$root/LICENSE" "$stage/LICENSE"

cat >"$stage/video-screenshot.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Video Screenshot
Comment=Frame-accurate screenshots from video
Exec=video-screenshot %f
Terminal=false
Categories=AudioVideo;Video;
MimeType=video/x-matroska;video/mp4;video/webm;
EOF

cat >"$stage/README.txt" <<EOF
Video Screenshot $version (Linux x64, portable)

1. Install the runtime libraries once (Debian/Ubuntu):
     sudo apt install libmpv2 libwebkit2gtk-4.1-0 libgtk-3-0
2. Run ./video-screenshot from this folder. No installation or root needed.
   Settings live in ~/.config/dev.videoscreenshot.app and captures go to the
   folder configured in Settings -> Output.
3. libmpv and WebKitGTK are system libraries, so this archive is not fully
   self-contained. For a single-file build use the AppImage from the same
   release.

Capture files are written to the folder configured in Settings -> Output.
EOF

# Stable output: sorted entries, no owner metadata, no timestamps.
tar --sort=name --owner=0 --group=0 --numeric-owner --mtime='UTC 2020-01-01' \
  -czf "$archive" -C "$stage" .

echo "Portable package: $archive"
echo "Size: $(du -h "$archive" | cut -f1)"

# Only the archive ships; do not leave a directory tree in the artifacts folder.
rm -rf "$stage"
