#!/bin/sh
# Sauvegarde chiffrée de la base PostgreSQL vers Google Cloud Storage.
#
# Variables attendues :
#   PGHOST, PGPORT, PGUSER, PGPASSWORD, PGDATABASE   connexion à la base
#   BACKUP_PASSPHRASE_FILE                           fichier contenant la phrase de chiffrement
#   GCS_BACKUP_BUCKET                                bucket de destination (sans gs://)
#   GCS_CREDENTIALS_FILE                             clé JSON du compte de service (écriture seule sur ce bucket)
#   BACKUP_PREFIX (optionnel)                        préfixe des objets, ex. production
#
# La durée de conservation est gérée par une règle de cycle de vie sur le bucket (voir docs/deploiement-vps.md).
set -eu
# Un échec de pg_dump doit faire échouer toute la sauvegarde (pas de fichier vide envoyé).
set -o pipefail

timestamp=$(date -u +%Y%m%dT%H%M%SZ)
prefix="${BACKUP_PREFIX:-production}"
workdir=$(mktemp -d)
file="${workdir}/${PGDATABASE}-${timestamp}.dump.gpg"

cleanup() { rm -rf "${workdir}"; }
trap cleanup EXIT

echo "{\"time\":\"$(date -u +%FT%TZ)\",\"level\":\"info\",\"message\":\"Début de la sauvegarde\",\"file\":\"$(basename "$file")\"}"

pg_dump --format=custom --no-owner --no-privileges \
  | gpg --batch --yes --symmetric --cipher-algo AES256 \
        --passphrase-file "${BACKUP_PASSPHRASE_FILE}" --output "${file}"

export RCLONE_CONFIG_GCS_TYPE="google cloud storage"
export RCLONE_CONFIG_GCS_SERVICE_ACCOUNT_FILE="${GCS_CREDENTIALS_FILE}"
export RCLONE_CONFIG_GCS_BUCKET_POLICY_ONLY="true"

rclone copyto "${file}" "gcs:${GCS_BACKUP_BUCKET}/${prefix}/$(basename "$file")" --no-traverse

size=$(wc -c < "${file}")
echo "{\"time\":\"$(date -u +%FT%TZ)\",\"level\":\"info\",\"message\":\"Sauvegarde envoyée\",\"bytes\":${size}}"

# Fichiers stockés sur le serveur (stockage « Serveur » du back-office), s'il y en a.
if [ -d /app-data/media ]; then
  media="${workdir}/media-${timestamp}.tar.gpg"
  tar -C /app-data -cf - media \
    | gpg --batch --yes --symmetric --cipher-algo AES256 \
          --passphrase-file "${BACKUP_PASSPHRASE_FILE}" --output "${media}"
  rclone copyto "${media}" "gcs:${GCS_BACKUP_BUCKET}/${prefix}/$(basename "$media")" --no-traverse
  echo "{\"time\":\"$(date -u +%FT%TZ)\",\"level\":\"info\",\"message\":\"Fichiers envoyés\",\"bytes\":$(wc -c < "${media}")}"
fi
