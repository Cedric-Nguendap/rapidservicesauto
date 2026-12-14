#!/usr/bin/env bash
# Point d'entrée du déploiement continu, côté serveur. C'est la SEULE commande que la clé SSH de la CI
# peut lancer : elle est imposée dans ~/.ssh/authorized_keys de l'utilisateur deploy :
#
#   command="/home/deploy/rsa/scripts/ci-deploy.sh",no-port-forwarding,no-X11-forwarding,no-agent-forwarding,no-pty ssh-ed25519 AAAA… github-actions
#
# La CI envoie « deploy <version> » et, sur l'entrée standard, une archive des fichiers de déploiement du
# commit (compose, scripts, docker/) : le serveur reste ainsi aligné sur le code déployé, sans le code source.
# Puis : ./scripts/deploy.sh --tag <version>. En cas d'échec, retour automatique à la version précédente
# (désactivable : CI_AUTO_ROLLBACK=false dans .env) et code de sortie en erreur pour faire échouer la CI.
set -euo pipefail

DIR="$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)"
cd "$DIR"
log() { printf '[ci-deploy %s] %s\n' "$(date -u +%H:%M:%S)" "$*"; }

# Seule forme acceptée : « deploy <version> » (pas de shell, pas d'autre commande).
read -r action version extra <<< "${SSH_ORIGINAL_COMMAND:-}"
if [[ "${action:-}" != deploy || -z "${version:-}" || -n "${extra:-}" || ! "$version" =~ ^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$ ]]; then
  log "Commande refusée : « ${SSH_ORIGINAL_COMMAND:-} » (attendu : deploy <version>)" >&2
  exit 2
fi

# Un seul déploiement à la fois (deux envois rapprochés attendent leur tour).
exec 9> "$DIR/.deploy.lock"
flock 9

# Fichiers de déploiement reçus : seuls les chemins attendus sont recopiés ; .env, secrets et
# historique ne sont jamais touchés. --remove-destination crée de nouveaux fichiers, ce qui évite
# d'écraser ce script pendant qu'il s'exécute.
staging="$(mktemp -d)"
trap 'rm -rf "$staging"' EXIT
if [[ ! -t 0 ]]; then
  tar -xzf - -C "$staging" --no-same-owner --no-same-permissions
  for path in docker-compose.prod.yml scripts/deploy.sh scripts/ci-deploy.sh docker/apache docker/backup; do
    [[ -e "$staging/$path" ]] || continue
    mkdir -p "$(dirname "$path")"
    cp -R --remove-destination "$staging/$path" "$(dirname "$path")/"
  done
  chmod +x scripts/deploy.sh scripts/ci-deploy.sh docker/backup/*.sh 2>/dev/null || true
  log "Fichiers de déploiement mis à jour"
fi

log "Déploiement de la version ${version}"
if ./scripts/deploy.sh --tag "$version"; then
  log "Version ${version} en ligne"
  exit 0
fi

auto="$(sed -n -E 's/^CI_AUTO_ROLLBACK=([a-z]+).*/\1/p' .env | tail -n 1)"
if [[ "${auto:-true}" != false ]]; then
  log "Échec : retour à la version précédente"
  ./scripts/deploy.sh --rollback || log "Retour arrière impossible : intervention manuelle nécessaire" >&2
fi
exit 1
