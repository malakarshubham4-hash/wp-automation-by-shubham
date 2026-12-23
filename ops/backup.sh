#!/usr/bin/env bash
set -euo pipefail

# Automated ReplySetu Backup Script (PostgreSQL + Baileys Auth Sessions)
# Install in cron: 0 2 * * * /opt/replysetu/ops/backup.sh >> /var/log/replysetu-backup.log 2>&1

BACKUP_ROOT="${BACKUP_ROOT:-/var/backups/replysetu}"
DATA_DIR="${DATA_DIR:-/var/lib/replysetu}"
DATABASE_URL="${DATABASE_URL:-}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
DEST="${BACKUP_ROOT}/${STAMP}"

mkdir -p "${DEST}"

if [ -n "${DATABASE_URL}" ]; then
  echo "[${STAMP}] Dumping PostgreSQL database..."
  pg_dump "${DATABASE_URL}" --format=custom --file="${DEST}/postgres.dump"
else
  echo "[${STAMP}] Archiving embedded PGlite directory..."
  if [ -d "${DATA_DIR}/pgdata" ]; then
    tar -czf "${DEST}/pgdata.tar.gz" -C "${DATA_DIR}" pgdata
  fi
fi

if [ -d "${DATA_DIR}/auth" ]; then
  echo "[${STAMP}] Backing up Baileys WhatsApp auth sessions..."
  tar -czf "${DEST}/wa-auth.tar.gz" -C "${DATA_DIR}" auth
fi

echo "[${STAMP}] Pruning backups older than ${RETENTION_DAYS} days..."
find "${BACKUP_ROOT}" -mindepth 1 -maxdepth 1 -type d -mtime +"${RETENTION_DAYS}" -exec rm -rf {} +

echo "[${STAMP}] Backup completed at ${DEST}"
