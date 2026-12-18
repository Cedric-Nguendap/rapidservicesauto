#!/usr/bin/env bash
# Déploie la pile Docker Swarm sur le VPS, À DISTANCE : exécuté par GitHub Actions (ou depuis un poste),
# jamais sur le serveur. Le Docker du serveur est piloté par SSH (DOCKER_HOST=ssh://root@vps).
#
#   DOCKER_HOST=ssh://root@vps RSA_ENV_FILE=production.env BACKUP_PASSPHRASE=… \
#     ./scripts/stack-deploy.sh docker.io/compte/rapide-services-auto 1.2.0
#
# Variables :
#   DOCKER_HOST               Docker du serveur (ssh://utilisateur@hôte:port)
#   RSA_ENV_FILE              fichier de configuration de production (contenu du secret PRODUCTION_ENV)
#   BACKUP_PASSPHRASE         phrase de chiffrement des sauvegardes (obligatoire, 32 caractères minimum)
#   GCS_BACKUP_CREDENTIALS    clé JSON du compte de service des sauvegardes (facultatif)
#   STACK_NAME                nom de la pile (défaut rsa ; ex. rsa-staging)
set -euo pipefail

cd "$(dirname "$0")/.."
say() { printf '\n\033[1;34m▶ %s\033[0m\n' "$*"; }
fail() { printf '\n\033[1;31m✖ %s\033[0m\n' "$*" >&2; exit 1; }

IMAGE="${1:-}"; VERSION="${2:-}"
[[ -n "$IMAGE" && "$VERSION" =~ ^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$ ]] || fail "Usage : stack-deploy.sh <docker.io/compte/depot> <version>"
[[ -n "${DOCKER_HOST:-}" ]] || fail "DOCKER_HOST manquant (ex. ssh://root@vps)."
[[ -f "${RSA_ENV_FILE:-}" ]] || fail "RSA_ENV_FILE : fichier de configuration introuvable."
BACKUP_PASSPHRASE="${BACKUP_PASSPHRASE:-}"
[[ ${#BACKUP_PASSPHRASE} -ge 32 ]] || fail "BACKUP_PASSPHRASE manquante ou trop courte (32 caractères minimum)."
STACK_NAME="${STACK_NAME:-rsa}"
export STACK_NAME RSA_ENV_FILE="$(cd "$(dirname "$RSA_ENV_FILE")" && pwd)/$(basename "$RSA_ENV_FILE")"

# Lecture du fichier de configuration SANS l'exécuter (valeurs avec espaces, guillemets, < >…).
while IFS= read -r line || [[ -n "$line" ]]; do
  line="${line%$'\r'}"
  [[ "$line" =~ ^[[:space:]]*(#|$) ]] && continue
  [[ "$line" =~ ^([A-Za-z_][A-Za-z0-9_]*)=(.*)$ ]] || fail "Ligne invalide dans la configuration : ${line%%=*}"
  key="${BASH_REMATCH[1]}"; value="${BASH_REMATCH[2]}"
  if [[ "$value" =~ ^\"(.*)\"$ || "$value" =~ ^\'(.*)\'$ ]]; then value="${BASH_REMATCH[1]}"; fi
  export "$key=$value"
done < "$RSA_ENV_FILE"

# Contrôles avant de toucher au serveur : mieux vaut un refus clair qu'une application qui ne démarre pas.
APP_SECRET="${APP_SECRET:-}"; PROXY_SHARED_SECRET="${PROXY_SHARED_SECRET:-}"
[[ "${APP_URL:-}" == https://* ]] || fail "APP_URL doit être l'adresse publique en https (celle du Proxy Host)."
[[ ${#APP_SECRET} -ge 32 ]] || fail "APP_SECRET : 32 caractères minimum."
[[ ${#PROXY_SHARED_SECRET} -ge 32 ]] || fail "PROXY_SHARED_SECRET : 32 caractères minimum (le même que dans Nginx Proxy Manager)."
[[ "${POSTGRES_PASSWORD:-}" =~ ^[A-Za-z0-9]{24,}$ ]] || fail "POSTGRES_PASSWORD : 24 lettres ou chiffres minimum."
[[ -n "${POSTGRES_USER:-}" && -n "${POSTGRES_DB:-}" ]] || fail "POSTGRES_USER et POSTGRES_DB sont obligatoires."
export APP_IMAGE="${IMAGE}:${VERSION}" BACKUP_IMAGE="${IMAGE}:backup-${VERSION}"

# Secrets Swarm : fichiers temporaires (supprimés à la fin), nom suffixé par l'empreinte du contenu.
work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT
printf '%s' "$BACKUP_PASSPHRASE" > "$work/backup-passphrase"
gcs="${GCS_BACKUP_CREDENTIALS:-}"; [[ -n "$gcs" ]] || gcs='{}'     # « {} » : pas de copie hors serveur
printf '%s' "$gcs" > "$work/gcs-backup.json"
chmod 600 "$work"/*
digest() { sha256sum "$1" | cut -c1-12; }
export BACKUP_PASSPHRASE_FILE="$work/backup-passphrase" BACKUP_PASSPHRASE_VERSION="$(digest "$work/backup-passphrase")"
export GCS_BACKUP_FILE="$work/gcs-backup.json" GCS_BACKUP_VERSION="$(digest "$work/gcs-backup.json")"

say "Serveur Docker ${DOCKER_HOST#ssh://}"
swarm="$(docker info --format '{{.Swarm.LocalNodeState}} {{.Swarm.ControlAvailable}}')" || fail "Docker du serveur injoignable par SSH.
  « Permission denied » : la clé publique n'est pas dans ~/.ssh/authorized_keys de l'utilisateur SSH
  (root par défaut), ou les droits sont trop ouverts (chmod 700 ~/.ssh ; chmod 600 ~/.ssh/authorized_keys).
  « Host key verification failed » : SSH_KNOWN_HOSTS ne correspond pas au serveur (refaire ssh-keyscan).
  Voir docs/deploiement-vps.md, §1.1."
[[ "$swarm" == "active true" ]] || fail "Le serveur n'est pas un manager Docker Swarm actif (docker swarm init)."

say "Déploiement de ${APP_IMAGE} (pile ${STACK_NAME})"
docker stack deploy --with-registry-auth --prune --detach=false -c docker-stack.yml "$STACK_NAME"

# Swarm attend la bonne santé de la nouvelle version ; s'il est revenu à l'ancienne, c'est un échec.
say "Vérification de la mise à jour"
web="${STACK_NAME}_web"
# Swarm épingle l'empreinte (…:1.2.0@sha256:…) et peut abréger le nom du registre : on compare l'étiquette.
deployed() { [[ "$1" == *":${VERSION}" || "$1" == *":${VERSION}@"* ]]; }
for _ in $(seq 1 60); do
  state="$(docker service inspect "$web" --format '{{if .UpdateStatus}}{{.UpdateStatus.State}}{{end}}')"
  replicas="$(docker service ls --filter "name=$web" --format '{{.Replicas}}' | head -n 1)"
  case "$state" in
    rollback_*|paused)
      docker service ps "$web" --no-trunc --format '{{.Image}} {{.CurrentState}} {{.Error}}' | head -n 5
      fail "La version ${VERSION} n'a pas démarré correctement : Swarm est revenu à la version précédente." ;;
    completed|'')
      running="$(docker service inspect "$web" --format '{{.Spec.TaskTemplate.ContainerSpec.Image}}')"
      if deployed "$running" && [[ "$replicas" == "1/1" ]]; then
        say "Version ${VERSION} en ligne"
        break
      fi ;;
  esac
  sleep 10
done
deployed "${running:-}" && [[ "${replicas:-}" == "1/1" ]] || fail "Délai dépassé : voir « docker service ps ${web} » sur le serveur."

# Anciennes versions des secrets : supprimées si plus utilisées (un secret utilisé est conservé par Swarm).
for prefix in "${STACK_NAME}_backup_passphrase_" "${STACK_NAME}_gcs_backup_"; do
  docker secret ls --filter "name=$prefix" --format '{{.Name}}' | while read -r name; do
    [[ "$name" == *"_${BACKUP_PASSPHRASE_VERSION}" || "$name" == *"_${GCS_BACKUP_VERSION}" ]] || docker secret rm "$name" >/dev/null 2>&1 || true
  done
done

docker stack services "$STACK_NAME"
