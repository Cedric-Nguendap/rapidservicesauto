# Conteneur de sauvegarde : pg_dump (même version majeure que la base) + chiffrement GPG
# + envoi vers un bucket Google Cloud Storage dédié via rclone.
FROM postgres:16-alpine

RUN apk add --no-cache rclone gnupg tzdata

COPY backup.sh /usr/local/bin/backup.sh
COPY entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod +x /usr/local/bin/backup.sh /usr/local/bin/entrypoint.sh

ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
