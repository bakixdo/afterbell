#!/usr/bin/env bash
# Host AFTERBELL on this Mac: launchd services that start at login, restart on crash and survive reboots.
#   bash deploy/mac/install.sh      (re-run after pulling new code; it rebuilds and reloads)
#   bash deploy/mac/uninstall.sh    (stop and remove everything)
set -euo pipefail
APP_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$APP_DIR"
LA="$HOME/Library/LaunchAgents"
UIDN="$(id -u)"
NODE_BIN="$(dirname "$(command -v node)")"
PATHV="$HOME/.local/bin:$NODE_BIN:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
mkdir -p "$LA" var/logs

echo "== build"
npm run db:migrate >/dev/null
NODE_ENV=production npm run build >/dev/null
echo "   ok"

plist() { # label, keepalive(true|false), program args..., [calendar via CAL env]
  local label="$1" keep="$2"; shift 2
  local args=""; for a in "$@"; do args+="<string>$a</string>"; done
  local extra="<key>KeepAlive</key><$keep/><key>RunAtLoad</key><true/>"
  [ -n "${CAL:-}" ] && extra="<key>StartCalendarInterval</key><dict>$CAL</dict>"
  cat > "$LA/$label.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>$label</string>
<key>ProgramArguments</key><array>$args</array>
<key>WorkingDirectory</key><string>$APP_DIR</string>
<key>EnvironmentVariables</key><dict>
  <key>PATH</key><string>$PATHV</string>
  <key>HOME</key><string>$HOME</string>
  <key>NODE_ENV</key><string>production</string>
</dict>
$extra
<key>ThrottleInterval</key><integer>10</integer>
<key>StandardOutPath</key><string>$APP_DIR/var/logs/${label#com.afterbell.}.log</string>
<key>StandardErrorPath</key><string>$APP_DIR/var/logs/${label#com.afterbell.}.log</string>
</dict></plist>
EOF
}

plist com.afterbell.web    true  "$NODE_BIN/npx" next start -p 3107 -H 127.0.0.1
plist com.afterbell.worker true  "$NODE_BIN/npm" run worker
# bash and launchd scripts go through Node: launchd-started /bin/bash may not read ~/Desktop (macOS privacy)
plist com.afterbell.tunnel true  "$NODE_BIN/node" "$APP_DIR/deploy/mac/run.mjs" deploy/mac/tunnel.sh
# keep the Mac awake (idle + system sleep) while these services run; closing the lid still sleeps it
plist com.afterbell.awake  true  /usr/bin/caffeinate -ims
CAL="<key>Hour</key><integer>3</integer><key>Minute</key><integer>15</integer>" plist com.afterbell.backup false "$NODE_BIN/node" "$APP_DIR/deploy/mac/run.mjs" deploy/backup.sh

echo "== (re)load services"
# bootout returns before the job is gone; bootstrapping too early fails with "5: Input/output error".
reload() {
  local label="com.afterbell.$1"
  launchctl bootout "gui/$UIDN/$label" 2>/dev/null || true
  for _ in $(seq 1 40); do launchctl print "gui/$UIDN/$label" >/dev/null 2>&1 || break; sleep 0.25; done
  for try in 1 2 3; do
    launchctl bootstrap "gui/$UIDN" "$LA/$label.plist" 2>/dev/null && { echo "   $1 loaded"; return 0; }
    sleep 2
  done
  echo "   ✗ $1 failed to load: launchctl bootstrap gui/$UIDN $LA/$label.plist"
  return 1
}
failed=0
for l in web worker tunnel awake backup; do reload "$l" || failed=1; done
sleep 6
curl -fsS http://127.0.0.1:3107/api/status >/dev/null && echo "   web answers on 127.0.0.1:3107" || echo "   web not up yet: tail -f var/logs/web.log"
echo "Public URL (once cloudflared is installed): cat var/public-url.txt"
[ "$failed" = 0 ] || exit 1
