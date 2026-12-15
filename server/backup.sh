#!/bin/bash
set -e
BACKUP_DIR=/opt/mahjong-ledger/backups
mkdir -p "$BACKUP_DIR"
DATE=$(date +%Y%m%d-%H%M%S)
sqlite3 /opt/mahjong-ledger/data/ledger.db ".backup $BACKUP_DIR/ledger-$DATE.db"
find "$BACKUP_DIR" -name "ledger-*.db" -mtime +14 -delete
echo "[$(date)] backup done: ledger-$DATE.db"
