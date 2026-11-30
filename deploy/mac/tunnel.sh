#!/usr/bin/env bash
# Public HTTPS for the Mac-hosted AFTERBELL via a free Cloudflare quick tunnel (no account, no domain).
# Run by launchd (com.afterbell.tunnel). Waits until cloudflared is installed, then keeps the tunnel up.
# A quick tunnel gets a new random https://….trycloudflare.com address each time it starts; this script
# writes that address to APP_ORIGIN in .env.local, restarts the web app, and records it in var/public-url.txt.
set -uo pipefail
APP_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$APP_DIR"
mkdir -p var

find_cf() {
  for c in "${CLOUDFLARED:-}" "$(command -v cloudflared 2>/dev/null)" /opt/homebrew/bin/cloudflared /usr/local/bin/cloudflared "$HOME/.afterbell/bin/cloudflared"; do
    [ -n "$c" ] && [ -x "$c" ] && { echo "$c"; return 0; }
  done
  return 1
}

# Named tunnel for your own domain (stable address). Set in .env.local after `cloudflared tunnel login`:
#   AFTERBELL_TUNNEL=afterbell
#   AFTERBELL_PUBLIC_URL=https://afterbellagents.xyz
AFTERBELL_TUNNEL="$(grep -E '^AFTERBELL_TUNNEL=' .env.local | tail -1 | cut -d= -f2-)"
AFTERBELL_PUBLIC_URL="$(grep -E '^AFTERBELL_PUBLIC_URL=' .env.local | tail -1 | cut -d= -f2-)"

until CF="$(find_cf)"; do
  echo "$(date -Is) waiting for cloudflared to be installed (see deploy/mac/README.md)"
  sleep 30
done
echo "$(date -Is) using $CF"

set_origin() {
  local url="$1"
  if grep -q '^APP_ORIGIN=' .env.local; then
    sed -i '' "s#^APP_ORIGIN=.*#APP_ORIGIN=$url#" .env.local
  else
    printf '\nAPP_ORIGIN=%s\n' "$url" >> .env.local
  fi
  echo "$url" > var/public-url.txt
  launchctl kickstart -k "gui/$(id -u)/com.afterbell.web" >/dev/null 2>&1 || true
  osascript -e "display notification \"$url\" with title \"AFTERBELL is live\" sound name \"Glass\"" >/dev/null 2>&1 || true
  echo "$(date -Is) public URL: $url"
}

if [ -n "$AFTERBELL_TUNNEL" ] && [ -n "$AFTERBELL_PUBLIC_URL" ]; then
  [ "$AFTERBELL_PUBLIC_URL" != "$(cat var/public-url.txt 2>/dev/null)" ] && set_origin "$AFTERBELL_PUBLIC_URL"
  echo "$(date -Is) named tunnel $AFTERBELL_TUNNEL -> $AFTERBELL_PUBLIC_URL"
  exec "$CF" tunnel --no-autoupdate run --url http://127.0.0.1:3107 "$AFTERBELL_TUNNEL"
fi

# No domain configured: free quick tunnel with a random trycloudflare.com address.
"$CF" tunnel --no-autoupdate --url http://127.0.0.1:3107 2>&1 | while IFS= read -r line; do
  echo "$line"
  url="$(printf '%s' "$line" | grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' | head -1)"
  if [ -n "$url" ] && [ "$url" != "$(cat var/public-url.txt 2>/dev/null)" ]; then set_origin "$url"; fi
done
# cloudflared exited; launchd restarts this script.
sleep 5
