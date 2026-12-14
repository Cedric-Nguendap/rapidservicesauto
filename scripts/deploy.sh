#!/usr/bin/env bash
# Déploiement (première installation, mise à jour, retour arrière) sur le VPS Linux, derrière Apache.
#
#   ./scripts/deploy.sh                 images de .env (APP_IMAGE, BACKUP_IMAGE) téléchargées depuis Docker Hub
#   ./scripts/deploy.sh --tag 1.2.0     passe APP_IMAGE et BACKUP_IMAGE à la version 1.2.0 dans .env, puis déploie
#   ./scripts/deploy.sh --rollback      revient à la version déployée avant la version actuelle
#   ./scripts/deploy.sh --build         sans registre : construit l'image sur le serveur depuis le code (git pull avant)
#
# Étapes : vérifications, images, migrations (automatiques avant web et worker), redémarrage,
# attente de l'application en bonne santé, nettoyage. En cas d'échec, rien n'est supprimé et la
# version précédente reste disponible : ./scripts/deploy.sh --rollback (voir docs/deploiement-vps.md, §5).
#
# Dépôt privé Docker Hub : se connecter une fois sur le serveur avec un jeton d'accès en lecture seule
#   docker login -u <compte>          (le mot de passe demandé est le jeton, jamais le mot de passe du compte)
set -euo pipefail

cd "$(dirname "$0")/.."
COMPOSE=(docker compose -f docker-compose.prod.yml --env-file .env)
HISTORY=.deploy-history
BUILD=0
ROLLBACK=0
TAG=""

say() { printf '\n\033[1;34m▶ %s\033[0m\n' "$*"; }
fail() { printf '\n\033[1;31m✖ %s\033[0m\n' "$*" >&2; exit 1; }
usage() { sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'; exit "${1:-0}"; }

while (( $# )); do
  case "$1" in
    --build) BUILD=1 ;;
    --tag) TAG="${2:-}"; [[ -n "$TAG" ]] || fail "--tag : version attendue (ex. --tag 1.2.0)"; shift ;;
    --rollback) ROLLBACK=1 ;;
    -h|--help) usage ;;
    *) printf 'Option inconnue : %s\n\n' "$1" >&2; usage 1 ;;
  esac
  shift
done

[[ -f .env ]] || fail "Fichier .env absent : cp .env.example .env puis le compléter (voir docs/deploiement-vps.md)."
[[ "$(stat -c %a .env)" == "600" ]] || fail "Le fichier .env doit avoir les droits 600 : chmod 600 .env"
[[ -f secrets/backup-passphrase ]] || fail "secrets/backup-passphrase manquant (voir docs/deploiement-vps.md, §3)."

# Retour arrière : dernière version déployée avec succès différente de celle inscrite dans .env
# (fonctionne aussi après un déploiement raté, qui n'est jamais inscrit dans l'historique).
if (( ROLLBACK )); then
  current="$(sed -n -E 's#^APP_IMAGE=.*:([A-Za-z0-9_.-]+)$#\1#p' .env)"
  [[ -f "$HISTORY" ]] && TAG="$(awk -v c="$current" '$2 != c { v = $2 } END { print v }' "$HISTORY")"
  [[ -n "$TAG" ]] || fail "Aucune version précédente connue dans $HISTORY."
  say "Retour de la version ${current} à la version ${TAG}"
fi

# Nouvelle version : seule l'étiquette (après le dernier « : ») change ; BACKUP_IMAGE garde son préfixe « backup- ».
if [[ -n "$TAG" ]]; then
  [[ "$TAG" =~ ^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$ ]] || fail "Version invalide : $TAG"
  sed -i -E "s#^(APP_IMAGE=[^[:space:]]*):[A-Za-z0-9_.-]+\$#\1:${TAG}#" .env
  sed -i -E "s#^(BACKUP_IMAGE=[^[:space:]]*):(backup-)?[A-Za-z0-9_.-]+\$#\1:\2${TAG}#" .env
fi

set -a; . ./.env; set +a
PORT="${APP_PORT:-3000}"
BIND="${APP_BIND:-127.0.0.1}"
[[ "${APP_URL:-}" == https://* ]] || fail "APP_URL doit être l'adresse publique en https (celle servie par Apache)."
[[ -n "${APP_IMAGE:-}" ]] || fail "APP_IMAGE manquant dans .env (ex. docker.io/compte/rapide-services-auto:1.0.0)."

say "Configuration de Docker Compose"
"${COMPOSE[@]}" config --quiet

pull() {
  "${COMPOSE[@]}" pull "$@" && return 0
  fail "Téléchargement impossible. Vérifier la version dans .env et la connexion au registre :
  docker login -u <compte-docker-hub>      (jeton d'accès en lecture seule comme mot de passe)"
}

if (( BUILD )); then
  say "Construction de l'image ${APP_IMAGE} sur le serveur"
  "${COMPOSE[@]}" build web backup
else
  say "Téléchargement de ${APP_IMAGE}"
  pull migrate web worker
  if [[ -n "${BACKUP_IMAGE:-}" ]]; then
    say "Téléchargement de ${BACKUP_IMAGE}"
    pull backup
  else
    say "BACKUP_IMAGE vide : construction du service de sauvegarde sur le serveur"
    "${COMPOSE[@]}" build backup
  fi
fi

say "Migrations puis démarrage (web, worker, sauvegardes)"
"${COMPOSE[@]}" up -d --remove-orphans

say "Attente de l'application sur ${BIND}:${PORT}"
for _ in $(seq 1 60); do
  if curl -fsS "http://${BIND}:${PORT}/api/health/live" >/dev/null 2>&1; then
    curl -fsS "http://${BIND}:${PORT}/api/health" || true
    echo
    # Historique « date version image » : sert à --rollback.
    current="${APP_IMAGE##*:}"
    if [[ ! -f "$HISTORY" ]] || [[ "$(tail -n 1 "$HISTORY" | awk '{print $2}')" != "$current" ]]; then
      printf '%s %s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$current" "$APP_IMAGE" >> "$HISTORY"
    fi
    say "Application en ligne : ${APP_URL} (version ${current})"
    docker image prune -f >/dev/null
    "${COMPOSE[@]}" ps
    exit 0
  fi
  sleep 5
done

"${COMPOSE[@]}" ps
"${COMPOSE[@]}" logs --tail=80 migrate web
fail "L'application ne répond pas après 5 minutes : voir les journaux ci-dessus. Revenir en arrière : ./scripts/deploy.sh --rollback"
