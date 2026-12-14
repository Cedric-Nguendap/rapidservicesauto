#!/usr/bin/env bash
# Construit et publie les images sur Docker Hub, depuis un poste de développement (ou la CI).
#
#   DOCKERHUB_REPOSITORY=compte/rapide-services-auto ./scripts/release.sh 1.2.0
#
# Publie dans UN seul dépôt (compatible avec le dépôt privé gratuit de Docker Hub) :
#   <dépôt>:1.2.0          application (web, worker, migrations)     + <dépôt>:latest
#   <dépôt>:backup-1.2.0   service de sauvegarde                     + <dépôt>:backup-latest
#
# Prérequis : Docker avec buildx, et `docker login -u <compte>` (jeton d'accès « Read & Write »).
# Variables : DOCKERHUB_REPOSITORY (obligatoire), PLATFORMS (défaut linux/amd64 ; ex. linux/amd64,linux/arm64
# pour un VPS ARM), ALLOW_DIRTY=1 pour publier malgré des modifications non commitées (déconseillé).
# Ensuite, sur le serveur : ./scripts/deploy.sh --tag 1.2.0
set -euo pipefail

cd "$(dirname "$0")/.."
say() { printf '\n\033[1;34m▶ %s\033[0m\n' "$*"; }
fail() { printf '\n\033[1;31m✖ %s\033[0m\n' "$*" >&2; exit 1; }

VERSION="${1:-}"
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]] || fail "Version attendue au format 1.2.0 (ex. ./scripts/release.sh 1.2.0)."
REPO="${DOCKERHUB_REPOSITORY:-}"
[[ "$REPO" =~ ^[a-z0-9]+([._-][a-z0-9]+)*/[a-z0-9]+([._-][a-z0-9]+)*$ ]] || fail "DOCKERHUB_REPOSITORY attendu au format compte/depot (minuscules)."
IMAGE="docker.io/${REPO}"
PLATFORMS="${PLATFORMS:-linux/amd64}"

if [[ -z "${ALLOW_DIRTY:-}" ]] && [[ -n "$(git status --porcelain)" ]]; then
  fail "Des modifications ne sont pas commitées : la version publiée doit correspondre à un commit."
fi
REVISION="$(git rev-parse --short HEAD)"
CREATED="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
LABELS=(--label "org.opencontainers.image.version=${VERSION}" --label "org.opencontainers.image.revision=${REVISION}" --label "org.opencontainers.image.created=${CREATED}")
PRERELEASE=0; [[ "$VERSION" == *-* ]] && PRERELEASE=1

docker buildx version >/dev/null 2>&1 || fail "docker buildx est requis (inclus dans Docker Desktop et docker-ce récents)."

say "Application ${IMAGE}:${VERSION} (${PLATFORMS}, commit ${REVISION})"
tags=(-t "${IMAGE}:${VERSION}"); (( PRERELEASE )) || tags+=(-t "${IMAGE}:latest")
docker buildx build --platform "$PLATFORMS" -f docker/Dockerfile "${LABELS[@]}" "${tags[@]}" --push .

say "Sauvegarde ${IMAGE}:backup-${VERSION}"
tags=(-t "${IMAGE}:backup-${VERSION}"); (( PRERELEASE )) || tags+=(-t "${IMAGE}:backup-latest")
docker buildx build --platform "$PLATFORMS" "${LABELS[@]}" "${tags[@]}" --push docker/backup

say "Publié. Sur le serveur : ./scripts/deploy.sh --tag ${VERSION}"
