#!/usr/bin/env bash
# Déploiement (première installation ou mise à jour) sur le VPS, derrière Apache.
#
#   ./scripts/deploy.sh            # image du registre (APP_IMAGE dans .env) : téléchargement puis redémarrage
#   ./scripts/deploy.sh --build    # pas de registre : construit l'image sur le serveur depuis le code (git pull avant)
#
# Étapes : vérifications, image, migrations (automatiques avant web et worker), redémarrage,
# attente de l'application en bonne santé, nettoyage. En cas d'échec, rien n'est supprimé :
# remettre l'ancien APP_IMAGE dans .env puis relancer (voir docs/deploiement-vps.md, §5).
set -euo pipefail

cd "$(dirname "$0")/.."
COMPOSE=(docker compose -f docker-compose.prod.yml --env-file .env)
BUILD=0
[[ "${1:-}" == "--build" ]] && BUILD=1

say() { printf '\n\033[1;34m▶ %s\033[0m\n' "$*"; }
fail() { printf '\n\033[1;31m✖ %s\033[0m\n' "$*" >&2; exit 1; }

[[ -f .env ]] || fail "Fichier .env absent : cp .env.example .env puis le compléter (voir docs/deploiement-vps.md)."
[[ "$(stat -c %a .env)" == "600" ]] || fail "Le fichier .env doit avoir les droits 600 : chmod 600 .env"
[[ -f secrets/backup-passphrase ]] || fail "secrets/backup-passphrase manquant (voir docs/deploiement-vps.md, §3)."

set -a; . ./.env; set +a
PORT="${APP_PORT:-3000}"
BIND="${APP_BIND:-127.0.0.1}"
[[ "${APP_URL:-}" == https://* ]] || fail "APP_URL doit être l'adresse publique en https (celle servie par Apache)."

say "Configuration de Docker Compose"
"${COMPOSE[@]}" config --quiet

if (( BUILD )); then
  say "Construction de l'image ${APP_IMAGE} sur le serveur"
  "${COMPOSE[@]}" build web
else
  say "Téléchargement de l'image ${APP_IMAGE}"
  "${COMPOSE[@]}" pull migrate web worker
fi

say "Migrations puis démarrage (web, worker, sauvegardes)"
"${COMPOSE[@]}" up -d --remove-orphans

say "Attente de l'application sur ${BIND}:${PORT}"
for i in $(seq 1 60); do
  if curl -fsS "http://${BIND}:${PORT}/api/health/live" >/dev/null 2>&1; then
    curl -fsS "http://${BIND}:${PORT}/api/health" || true
    echo
    say "Application en ligne : ${APP_URL}"
    docker image prune -f >/dev/null
    "${COMPOSE[@]}" ps
    exit 0
  fi
  sleep 5
done

"${COMPOSE[@]}" ps
"${COMPOSE[@]}" logs --tail=80 migrate web
fail "L'application ne répond pas après 5 minutes : voir les journaux ci-dessus."
