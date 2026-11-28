#!/usr/bin/env bash
# Build the web version (dist/ folder, ready to upload to any static host).
# Works on macOS and Linux.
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

echo "Building web version..."
npm run build:web

echo
echo "Done. Deploy the dist/ folder."
