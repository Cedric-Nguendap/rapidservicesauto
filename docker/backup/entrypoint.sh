#!/bin/sh
# Planifie la sauvegarde avec crond (BusyBox). Expression cron dans BACKUP_CRON (heure du conteneur, TZ).
set -eu

: "${BACKUP_CRON:=30 2 * * *}"

# crond n'hérite pas de l'environnement : on le transmet explicitement au script.
env | grep -E '^(PG|BACKUP_|GCS_|RCLONE_|TZ)' | sed 's/^/export /; s/=/="/; s/$/"/' > /etc/backup.env
chmod 600 /etc/backup.env

echo "${BACKUP_CRON} . /etc/backup.env && /usr/local/bin/backup.sh >> /proc/1/fd/1 2>&1" > /etc/crontabs/root

if [ "${BACKUP_RUN_ON_START:-false}" = "true" ]; then
  /usr/local/bin/backup.sh
fi

echo "Sauvegarde planifiée : ${BACKUP_CRON}"
exec crond -f -l 8
