#!/usr/bin/env bash
# Daily backup of data/ with 14-day rotation. Cron on the VPS, e.g.:
#   15 3 * * * /opt/move-mirror/scripts/backup-data.sh >> /var/log/move-mirror-backup.log 2>&1
# Env: DATA_DIR (default <repo>/data), BACKUP_DIR (default <repo>/backups), KEEP_DAYS (default 14).
set -euo pipefail
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DATA_DIR="${DATA_DIR:-$REPO/data}"
BACKUP_DIR="${BACKUP_DIR:-$REPO/backups}"
KEEP_DAYS="${KEEP_DAYS:-14}"
mkdir -p "$BACKUP_DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT="$BACKUP_DIR/move-mirror-data-$STAMP.tar.gz"
# The engine cache is regenerable and large: leave it out.
tar -czf "$OUT.partial" -C "$(dirname "$DATA_DIR")" --exclude="$(basename "$DATA_DIR")/engine-cache" "$(basename "$DATA_DIR")"
mv "$OUT.partial" "$OUT"
find "$BACKUP_DIR" -maxdepth 1 -name "move-mirror-data-*.tar.gz" -type f -mtime "+$KEEP_DAYS" -print -delete
echo "backup written: $OUT"
