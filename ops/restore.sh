#!/usr/bin/env bash
set -euo pipefail

# Automated BOT MAHARAJ Restore Script
# Usage: ./ops/restore.sh /var/backups/bot-maharaj/20261205T020000Z

BACKUP_DIR="${1:-}"
DATA_DIR="${DATA_DIR:-/var/lib/bot-maharaj}"
DATABASE_URL="${DATABASE_URL:-}"

if [ -z "${BACKUP_DIR}" ] || [ ! -d "${BACKUP_DIR}" ]; then
  echo "Usage: $0 <backup-directory>"
  exit 1
fi

if [ -f "${BACKUP_DIR}/postgres.dump" ] && [ -n "${DATABASE_URL}" ]; then
  echo "Restoring PostgreSQL dump..."
  pg_restore --clean --if-exists --dbname="${DATABASE_URL}" "${BACKUP_DIR}/postgres.dump"
elif [ -f "${BACKUP_DIR}/pgdata.tar.gz" ]; then
  echo "Restoring embedded pgdata..."
  mkdir -p "${DATA_DIR}"
  rm -rf "${DATA_DIR}/pgdata"
  tar -xzf "${BACKUP_DIR}/pgdata.tar.gz" -C "${DATA_DIR}"
fi

if [ -f "${BACKUP_DIR}/wa-auth.tar.gz" ]; then
  echo "Restoring WhatsApp auth sessions..."
  mkdir -p "${DATA_DIR}"
  rm -rf "${DATA_DIR}/auth"
  tar -xzf "${BACKUP_DIR}/wa-auth.tar.gz" -C "${DATA_DIR}"
fi

echo "Restore complete from ${BACKUP_DIR}. Restart BOT MAHARAJ service now."
