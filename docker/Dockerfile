# syntax=docker/dockerfile:1.7
#
# Image unique pour les services `web` (Next.js), `worker` (pg-boss) et `migrate`.
# Construite en plusieurs étapes ; l'image finale ne contient ni sources TypeScript,
# ni dépendances de développement, ni secrets. Exécution en utilisateur non root.

ARG NODE_VERSION=22-alpine

# ---------- Dépendances ----------
FROM node:${NODE_VERSION} AS deps
RUN corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml ./
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile

# ---------- Construction ----------
FROM node:${NODE_VERSION} AS build
RUN corepack enable
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN pnpm build

# ---------- pg_dump de la même version majeure que la base (postgres:16) ----------
# Les paquets Alpine récents ne proposent que des clients PostgreSQL plus récents, dont les sauvegardes
# ne se restaurent pas avec le pg_restore de la base 16 : on reprend celui de l'image officielle.
FROM postgres:16-alpine AS pgtools

# ---------- Image d'exécution ----------
FROM node:${NODE_VERSION} AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0

# Serveur Next.js autonome (inclut uniquement les dépendances nécessaires)
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
# Worker et script de migration (bundles autonomes) + migrations SQL
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/drizzle ./drizzle

# Outils des sauvegardes (Paramètres › Sauvegardes, exécutées par le worker) : pg_dump 16 et ses
# bibliothèques, gpg pour le chiffrement (tar est fourni par l'image). La construction échoue si pg_dump
# ne démarre pas.
COPY --from=pgtools /usr/local/bin/pg_dump /usr/local/bin/pg_restore /usr/local/bin/
COPY --from=pgtools /usr/local/lib/libpq.so.5* /usr/local/lib/
RUN apk add --no-cache gnupg zstd-libs lz4-libs zlib krb5-libs libldap tini \
 && pg_dump --version && gpg --version | head -n 1

# Dossier des fichiers envoyés (stockage « Serveur ») : volume monté par docker-compose.
RUN mkdir -p /app/data && chown node:node /app/data
ENV DATA_DIR=/app/data

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health/live || exit 1

# tini (PID 1) relaie les signaux d'arrêt et récupère les processus terminés (agent gpg des sauvegardes) :
# sans lui, ils resteraient « zombies » dans le conteneur du worker.
ENTRYPOINT ["/sbin/tini", "--"]
# Par défaut : serveur web. Le worker et les migrations surchargent la commande (docker-compose).
CMD ["node", "server.js"]
