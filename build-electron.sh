#!/usr/bin/env bash
# Build the Electron desktop version for the host platform:
#   macOS  -> dmg + zip     Linux -> AppImage + tar.gz
# (Building the Windows target from macOS/Linux needs Wine; use
# build-electron.bat on Windows instead.) Output lands in release/.
# If the output folder is locked (EBUSY - an app holding app.asar open),
# the build retries in fresh folders automatically.
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "[!] Node.js is not installed or not on PATH. Install it from https://nodejs.org"
  exit 1
fi

if [ ! -d node_modules ]; then
  echo "Installing dependencies..."
  npm install
fi

case "$(uname -s)" in
  Darwin) TARGET="-m" ;;
  Linux)  TARGET="-l" ;;
  *)      TARGET="-w" ;;
esac
PKG_TARGET="$([ "$TARGET" = "-m" ] && echo mac || { [ "$TARGET" = "-l" ] && echo linux || echo win; })"

echo "Building web bundle..."
npm run build:web

echo "Packaging Electron app..."
OUT=release
if ! npm run "build:electron:$PKG_TARGET"; then
  echo
  echo "[!] $OUT/ is locked (EBUSY) - an app is holding files inside it."
  OUT=release-fresh
  echo "    Retrying with the output folder $OUT/ ..."
  if ! npx electron-builder "$TARGET" -c.directories.output="$OUT"; then
    OUT="release-fresh-$$"
    echo "    Retrying with the output folder $OUT/ ..."
    npx electron-builder "$TARGET" -c.directories.output="$OUT"
  fi
fi

echo
echo "Done. Build output is in $OUT/."
