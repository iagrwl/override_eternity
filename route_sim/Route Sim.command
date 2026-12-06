#!/bin/zsh
# Double-click this file in Finder to open the route simulator in live mode.
# It re-runs the sim every time you save a file. Nothing is uploaded to the brain.
# Close this window (or press Ctrl+C) to stop it.
cd "$(dirname "$0")/.." || exit 1
if ! command -v python3 >/dev/null 2>&1; then
  echo "python3 was not found. Install Python 3 from python.org, then try again."
  read -r "?Press Return to close."
  exit 1
fi
exec python3 route_sim
