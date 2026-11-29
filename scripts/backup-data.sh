#!/usr/bin/env bash
# Daily backup of data/ with 14-day rotation. Cron on the VPS, e.g.:
#   15 3 * * * /opt/move-mirror/scripts/backup-data.sh >> /var/log/move-mirror-backup.log 2>&1
# Env: DATA_DIR (default <repo>/data), BACKUP_DIR (default <repo>/backups), KEEP_DAYS (default 14).
# Optional off-server copy: BACKUP_RSYNC_TARGET (e.g. u12345@u12345.your-storagebox.de:movemirror) mirrors
# BACKUP_DIR there with rsync over SSH on port 23 (Hetzner Storage Box). BACKUP_SSH_KEY picks the private key;
# BACKUP_SSH_PORT overrides the port. Both variables are also read from <repo>/.env when not set.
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

# Reads one variable from <repo>/.env (cron does not load it), without sourcing the whole file.
from_env_file() {
  [ -f "$REPO/.env" ] || return 0
  sed -n "s/^$1=//p" "$REPO/.env" | tail -n 1 | sed -e 's/^["'\'']//' -e 's/["'\'']$//'
}
BACKUP_RSYNC_TARGET="${BACKUP_RSYNC_TARGET:-$(from_env_file BACKUP_RSYNC_TARGET)}"
BACKUP_SSH_KEY="${BACKUP_SSH_KEY:-$(from_env_file BACKUP_SSH_KEY)}"
BACKUP_SSH_PORT="${BACKUP_SSH_PORT:-23}"
if [ -n "$BACKUP_RSYNC_TARGET" ]; then
  SSH_CMD="ssh -p $BACKUP_SSH_PORT -o BatchMode=yes -o StrictHostKeyChecking=accept-new"
  [ -n "$BACKUP_SSH_KEY" ] && SSH_CMD="$SSH_CMD -i $BACKUP_SSH_KEY"
  # --delete keeps the remote copy in step with the local 14-day rotation.
  rsync -az --delete --exclude="*.partial" -e "$SSH_CMD" "$BACKUP_DIR/" "$BACKUP_RSYNC_TARGET/"
  echo "backups mirrored to $BACKUP_RSYNC_TARGET"
fi
