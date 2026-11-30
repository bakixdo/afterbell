#!/usr/bin/env bash
# Consistent SQLite snapshot (safe while the app is running), kept for 14 days.
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; . ./.env.local; set +a
DB="${AFTERBELL_DB_PATH:-var/afterbell.db}"
mkdir -p var/backups
sqlite3 "$DB" ".backup 'var/backups/afterbell-$(date +%F).db'"
find var/backups -name 'afterbell-*.db' -mtime +14 -delete
echo "$(date -Is) backed up $DB"
