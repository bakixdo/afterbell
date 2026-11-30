#!/usr/bin/env bash
# Stop hosting AFTERBELL on this Mac: unload and remove the launchd services. Data in var/ is kept.
set -uo pipefail
for l in web worker tunnel awake backup; do
  launchctl bootout "gui/$(id -u)/com.afterbell.$l" 2>/dev/null
  rm -f "$HOME/Library/LaunchAgents/com.afterbell.$l.plist"
done
echo "AFTERBELL services stopped and removed."
