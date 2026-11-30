#!/usr/bin/env bash
# AFTERBELL one-shot server setup for a free Ubuntu 24.04 VM (Oracle Cloud Always Free, ARM or x86).
# Run as the normal "ubuntu" user from inside the cloned repo:   bash deploy/setup.sh
# Safe to re-run: it skips what is already done and rebuilds the app.
#
# Before running: create .env.local in the repo (copy deploy/env.production.example) and fill it in.
set -euo pipefail

APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
USER_NAME="$(id -un)"
cd "$APP_DIR"

say() { printf '\n\033[1;33m== %s\033[0m\n' "$*"; }
[ -f .env.local ] || { echo "Missing $APP_DIR/.env.local — copy deploy/env.production.example and fill it in first."; exit 1; }
# shellcheck disable=SC1091
set -a; . ./.env.local; set +a
: "${APP_ORIGIN:?Set APP_ORIGIN in .env.local, e.g. https://203-0-113-7.sslip.io}"
DOMAIN="${APP_ORIGIN#https://}"; DOMAIN="${DOMAIN%%/*}"

say "System packages"
sudo apt-get update -y
sudo apt-get install -y build-essential python3 git curl sqlite3 debian-keyring debian-archive-keyring apt-transport-https iptables-persistent

say "Node.js 24"
if ! node -v 2>/dev/null | grep -q '^v24'; then
  curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi
node -v

say "Caddy (automatic HTTPS)"
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
  sudo apt-get update -y && sudo apt-get install -y caddy
fi

say "Open ports 80/443 in the VM firewall (Oracle images block them by default)"
for p in 80 443; do
  sudo iptables -C INPUT -p tcp --dport "$p" -m state --state NEW -j ACCEPT 2>/dev/null \
    || sudo iptables -I INPUT 6 -p tcp --dport "$p" -m state --state NEW -j ACCEPT
done
sudo netfilter-persistent save

say "App: install, migrate, build"
mkdir -p "$(dirname "${AFTERBELL_DB_PATH:-var/afterbell.db}")" var
npm ci
npm run db:migrate
NODE_ENV=production npm run build

say "Hermes Agent (the six specialists)"
export PATH="$HOME/.local/bin:$PATH"
if ! command -v hermes >/dev/null; then
  curl -fsSL https://hermes-agent.nousresearch.com/install.sh | bash -s -- --non-interactive --skip-browser --skip-computer-use
fi
PROFILE="${HERMES_PROFILE:-afterbell}"
[ -d "$HOME/.hermes/profiles/$PROFILE" ] || hermes profile create "$PROFILE"
CFG="$HOME/.hermes/profiles/$PROFILE/config.yaml"
grep -q 'AFTERBELL (added by' "$CFG" 2>/dev/null || npm run hermes:check -- --init
# Point the profile at Anthropic + the model from .env.local (replaces any "model:" block at the top).
python3 - "$CFG" "${HERMES_PROVIDER:-anthropic}" "${HERMES_MODEL:-claude-opus-5-5}" <<'PY'
import re, sys
p, provider, model = sys.argv[1:4]
s = open(p).read()
block = f"model:\n  default: {model}\n  provider: {provider}\n"
s = re.sub(r"^model:\n(?:[ \t]+.*\n)*", block, s, count=1, flags=re.M) if re.search(r"^model:", s, re.M) else block + s
open(p, "w").write(s)
PY
KEYFILE="$HOME/.hermes/profiles/$PROFILE/.env"
if ! grep -q '^ANTHROPIC_API_KEY=.\+' "$KEYFILE" 2>/dev/null; then
  echo "⚠  No ANTHROPIC_API_KEY in $KEYFILE yet. Add it:  echo 'ANTHROPIC_API_KEY=sk-ant-…' >> $KEYFILE && chmod 600 $KEYFILE"
  echo "   Until then runs are labelled deterministic and the site does not claim six agents ran."
fi

say "Services (web + worker), restart on crash and on reboot"
for unit in afterbell-web afterbell-worker; do
  sed -e "s#__APP_DIR__#$APP_DIR#g" -e "s#__USER__#$USER_NAME#g" "deploy/$unit.service" | sudo tee "/etc/systemd/system/$unit.service" >/dev/null
done
sudo systemctl daemon-reload
sudo systemctl enable --now afterbell-web afterbell-worker
sudo systemctl restart afterbell-web afterbell-worker

say "HTTPS for $DOMAIN"
sed "s#__DOMAIN__#$DOMAIN#g" deploy/Caddyfile | sudo tee /etc/caddy/Caddyfile >/dev/null
sudo systemctl reload caddy || sudo systemctl restart caddy

say "Nightly database backup (keeps 14 days)"
CRON="15 3 * * * cd $APP_DIR && bash deploy/backup.sh >> var/backup.log 2>&1"
( crontab -l 2>/dev/null | grep -v 'deploy/backup.sh' ; echo "$CRON" ) | crontab -

say "Check"
sleep 5
curl -fsS "http://127.0.0.1:3107/api/status" >/dev/null && echo "✓ app answers on 127.0.0.1:3107" || echo "✗ app not answering yet: journalctl -u afterbell-web -n 50"
echo "Open $APP_ORIGIN (first HTTPS request can take ~30s while Caddy gets a certificate)."
