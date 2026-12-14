#!/bin/sh
# Sauvegarde chiffrée de la base PostgreSQL (et des fichiers envoyés) : copie locale dans /backups
# (volume du serveur, BACKUP_KEEP_DAYS jours) et, si un bucket est configuré, copie hors serveur sur
# Google Cloud Storage (recommandé : une sauvegarde uniquement sur le serveur disparaît avec lui).
#
# Variables attendues :
#   PGHOST, PGPORT, PGUSER, PGPASSWORD, PGDATABASE   connexion à la base
#   BACKUP_PASSPHRASE_FILE                           fichier contenant la phrase de chiffrement
#   BACKUP_DIR (défaut /backups), BACKUP_KEEP_DAYS (défaut 14)   copies locales et leur durée de conservation
#   GCS_BACKUP_BUCKET (optionnel)                    bucket de destination (sans gs://) ; vide : local seulement
#   GCS_CREDENTIALS_FILE (optionnel)                 clé JSON du compte de service (écriture seule sur ce bucket)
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

backup_dir="${BACKUP_DIR:-/backups}"
mkdir -p "${backup_dir}"
remote=0
if [ -n "${GCS_BACKUP_BUCKET:-}" ] && [ -s "${GCS_CREDENTIALS_FILE:-/nonexistent}" ]; then
  remote=1
  export RCLONE_CONFIG_GCS_TYPE="google cloud storage"
  export RCLONE_CONFIG_GCS_SERVICE_ACCOUNT_FILE="${GCS_CREDENTIALS_FILE}"
  export RCLONE_CONFIG_GCS_BUCKET_POLICY_ONLY="true"
fi

# Copie locale (toujours) puis copie hors serveur (si configurée).
store() {
  cp "$1" "${backup_dir}/"
  if [ "${remote}" = 1 ]; then rclone copyto "$1" "gcs:${GCS_BACKUP_BUCKET}/${prefix}/$(basename "$1")" --no-traverse; fi
  echo "{\"time\":\"$(date -u +%FT%TZ)\",\"level\":\"info\",\"message\":\"$2\",\"bytes\":$(wc -c < "$1"),\"offsite\":${remote}}"
}

store "${file}" "Sauvegarde de la base enregistrée"

# Fichiers stockés sur le serveur (stockage « Serveur » du back-office), s'il y en a.
if [ -d /app-data/media ]; then
  media="${workdir}/media-${timestamp}.tar.gpg"
  tar -C /app-data -cf - media \
    | gpg --batch --yes --symmetric --cipher-algo AES256 \
          --passphrase-file "${BACKUP_PASSPHRASE_FILE}" --output "${media}"
  store "${media}" "Sauvegarde des fichiers enregistrée"
fi

# Rotation des copies locales.
find "${backup_dir}" -maxdepth 1 -type f -name '*.gpg' -mtime "+${BACKUP_KEEP_DAYS:-14}" -delete
