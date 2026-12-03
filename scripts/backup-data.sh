#!/usr/bin/env bash
# Daily backup of data/ with 14-day rotation. Cron on the VPS, e.g.:
#   15 3 * * * /opt/move-mirror/scripts/backup-data.sh >> /var/log/move-mirror-backup.log 2>&1
# Env: DATA_DIR (default <repo>/data), BACKUP_DIR (default <repo>/backups), KEEP_DAYS (default 14).
# Optional off-server copy: BACKUP_RSYNC_TARGET (e.g. u12345@u12345.your-storagebox.de:movemirror) mirrors
# BACKUP_DIR there with rsync over SSH on port 23 (Hetzner Storage Box). The copy is add-only: files removed
# here (rotation, a wiped disk, a mistake) are never removed there. Rotate the remote with REMOTE_KEEP_DAYS
# (default 60, 0 keeps everything). BACKUP_SSH_KEY picks the private key;
# BACKUP_SSH_PORT overrides the port. Both variables are also read from <repo>/.env when not set.
# BACKUP_PING_URL (optional, also read from .env): a dead-man's-switch URL (e.g. healthchecks.io) called only
# after a fully successful run, so a missed or failed backup raises an alert there.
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
  # No --delete: a local loss must never propagate to the off-server copy.
  rsync -az --ignore-existing --exclude="*.partial" -e "$SSH_CMD" "$BACKUP_DIR/" "$BACKUP_RSYNC_TARGET/"
  echo "backups copied to $BACKUP_RSYNC_TARGET"
  # Remote rotation by file name date only (independent of what is left locally). 0 keeps everything.
  REMOTE_KEEP_DAYS="${REMOTE_KEEP_DAYS:-$(from_env_file REMOTE_KEEP_DAYS)}"
  REMOTE_KEEP_DAYS="${REMOTE_KEEP_DAYS:-60}"
  if [ "$REMOTE_KEEP_DAYS" -gt 0 ] 2>/dev/null; then
    CUTOFF="$(date -u -d "-$REMOTE_KEEP_DAYS days" +%Y%m%d 2>/dev/null || date -u -v-"$REMOTE_KEEP_DAYS"d +%Y%m%d)"
    HOST="${BACKUP_RSYNC_TARGET%%:*}"; RDIR="${BACKUP_RSYNC_TARGET#*:}"
    # Storage Box shells only allow simple commands, so list and delete file by file.
    for name in $($SSH_CMD "$HOST" ls "$RDIR" 2>/dev/null | grep -E '^move-mirror-data-[0-9]{8}T[0-9]{6}Z\.tar\.gz$' || true); do
      day="${name#move-mirror-data-}"; day="${day%%T*}"
      if [ "$day" -lt "$CUTOFF" ]; then $SSH_CMD "$HOST" rm "$RDIR/$name" && echo "remote pruned: $name"; fi
    done
  fi
fi

BACKUP_PING_URL="${BACKUP_PING_URL:-$(from_env_file BACKUP_PING_URL)}"
if [ -n "$BACKUP_PING_URL" ]; then
  curl -fsS -m 10 --retry 3 "$BACKUP_PING_URL" > /dev/null && echo "backup ping sent" || echo "backup ping failed (backup itself is fine)"
fi
