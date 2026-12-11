# RAPIDE SERVICES AUTO

Plateforme e-commerce de pièces automobiles et outil de gestion du garage.
*Votre véhicule, notre priorité !*

- Architecture et décisions : [docs/01-proposition-architecture.md](docs/01-proposition-architecture.md)
- Suivi des exigences : [docs/exigences.md](docs/exigences.md)
- Déploiement sur VPS : [docs/deploiement-vps.md](docs/deploiement-vps.md)

## Stack

Next.js 16 (App Router) · TypeScript strict · PostgreSQL 16 · Drizzle ORM · pg-boss (tâches de fond) ·
Zod · Tailwind CSS v4 · Google Cloud Storage (images) · PawaPay · Twilio · SMTP ·
Docker Compose sur VPS (Caddy, web, worker, PostgreSQL, sauvegardes).

## Démarrer en local

Prérequis : Node.js ≥ 20.9, pnpm 10, Docker.

```bash
pnpm install
cp .env.example .env            # valeurs de développement prêtes à l'emploi
docker compose up -d            # PostgreSQL (5433), faux Cloud Storage (4443), Mailpit (8025)
pnpm db:migrate                 # schéma de la base + files de tâches
pnpm dev                        # http://localhost:3000
pnpm worker                     # dans un second terminal : tâches de fond
```

État du système : http://localhost:3000/api/health (base de données et worker).

## Commandes

| Commande | Rôle |
|---|---|
| `pnpm dev` | Serveur de développement |
| `pnpm worker` | Worker de tâches de fond (développement) |
| `pnpm build` | Build de production (Next.js autonome + worker + migrations) |
| `pnpm lint` / `pnpm typecheck` | Qualité du code |
| `pnpm test` | Tests unitaires |
| `pnpm test:integration` | Tests d'intégration sur un PostgreSQL éphémère (Docker requis) |
| `pnpm db:generate` | Génère une migration SQL à partir des schémas Drizzle |
| `pnpm db:migrate` | Applique les migrations |

## Organisation du code

```
src/
  app/            Pages, Server Actions et routes API (interface uniquement)
  modules/        Logique métier, un dossier par module (à partir du lot 1.2)
  integrations/   Adaptateurs externes : PawaPay, Twilio, SMTP, Google Cloud Storage
  platform/       Socle : config, base, audit, paramètres, tâches, argent, erreurs, journaux
  worker/         Point d'entrée du worker et traitements des tâches
drizzle/          Migrations SQL versionnées
docker/           Dockerfile, Caddyfile, conteneur de sauvegarde
```

Règles : l'interface n'accède jamais directement à la base (vérifié par le lint) ; les montants sont
des entiers (`bigint`, module `platform/money`) ; aucun adaptateur simulé n'est accepté en production.
