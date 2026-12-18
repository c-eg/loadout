#!/usr/bin/env bash
set -euo pipefail

version=$(node -p "require('./package.json').version")
image=${1:-dist/Loadout-$version-linux-x86_64.AppImage}
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT

# Downloads may lose their execute bit. Leave the original untouched.
export LOADOUT_EXECUTABLE="$work/Loadout.AppImage"
install -m755 "$image" "$LOADOUT_EXECUTABLE"
(
  cd "$work"
  "$LOADOUT_EXECUTABLE" --appimage-extract >/dev/null
  cd squashfs-root
  desktop=uk.co.conoregan.loadout.desktop
  desktop-file-validate "$desktop"
  grep -Fx 'Name=Loadout' "$desktop"
  grep -Fx 'Exec=AppRun %U' "$desktop"
  grep -Fx 'StartupWMClass=uk.co.conoregan.loadout' "$desktop"
  grep -Fx 'Icon=loadout' "$desktop"
)
cmp out/main/loadout.png "$work/squashfs-root/loadout.png"

# Build a predecessor without changing the checkout or the candidate.
pnpm exec electron-builder --linux --publish never \
  --config.extraMetadata.version=0.0.0-test --config.directories.output="$work/previous"
export LOADOUT_PREVIOUS_APPIMAGE="$work/previous/Loadout-0.0.0-test-linux-x86_64.AppImage"

# Simulate a failing unshare probe. The packaged smoke must still see a
# sandboxed Chromium on a runner that permits real user namespaces.
mkdir "$work/bin"
ln -s /bin/false "$work/bin/unshare"
PATH="$work/bin:$PATH" pnpm test:packaged
