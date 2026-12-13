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

# Dossier des fichiers envoyés (stockage « Serveur ») : volume monté par docker-compose.
RUN mkdir -p /app/data && chown node:node /app/data
ENV DATA_DIR=/app/data

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/api/health/live || exit 1

# Par défaut : serveur web. Le worker et les migrations surchargent la commande (docker-compose).
CMD ["node", "server.js"]
