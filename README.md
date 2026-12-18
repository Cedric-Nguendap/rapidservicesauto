# RAPIDE SERVICES AUTO

Plateforme e-commerce de pièces automobiles et outil de gestion du garage.
*Votre véhicule, notre priorité !*

- Architecture et décisions : [docs/01-proposition-architecture.md](docs/01-proposition-architecture.md)
- Suivi des exigences : [docs/exigences.md](docs/exigences.md)
- Déploiement sur VPS : [docs/deploiement-vps.md](docs/deploiement-vps.md)
- Utilisation du back-office : [docs/guide-administration.md](docs/guide-administration.md)
- Sécurité (contrôles en place, risques acceptés) : [docs/securite.md](docs/securite.md)

## Stack

Next.js 16 (App Router) · TypeScript strict · PostgreSQL 16 · Drizzle ORM · pg-boss (tâches de fond) ·
Zod · Tailwind CSS v4 · Google Cloud Storage (images) · PawaPay · Twilio · SMTP ·
Docker Swarm sur VPS Linux derrière Nginx Proxy Manager (web, worker, PostgreSQL, sauvegardes). Chaque `git push` sur `main` teste, publie les images sur Docker Hub et déploie (GitHub Actions, rien à lancer sur le serveur).

## Démarrer en local

Prérequis : Node.js ≥ 22.12, pnpm 10, Docker.

```bash
pnpm install
cp .env.example .env            # valeurs de développement prêtes à l'emploi
docker compose up -d            # PostgreSQL (5433), faux Cloud Storage (4443), Mailpit (8025)
pnpm db:migrate                 # schéma de la base + files de tâches
pnpm seed:demo                  # facultatif : catalogue de démonstration (fictif)
pnpm admin:create               # compte super administrateur défini par ADMIN_* dans .env
pnpm dev                        # http://localhost:3000 (back-office : /admin)
pnpm worker                     # dans un second terminal : tâches de fond
```

En développement, les prestataires sont simulés : e-mails visibles dans Mailpit
(http://localhost:8025), SMS écrits dans `.data/outbox/` (`SMS_DRIVER=fake`), et paiements Mobile Money
simulés (`PAYMENT_DRIVER=fake`) selon la fin du numéro : `…048` solde insuffisant, `…068` échec, `…128` reste en attente, tout autre numéro réussit.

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
| `pnpm test:e2e` | Parcours navigateur Playwright sur le serveur local (base de démonstration + compte `ADMIN_*`) |
| `pnpm seed:demo` / `pnpm admin:create` | Données de démonstration / compte super administrateur |
| `pnpm db:generate` | Génère une migration SQL à partir des schémas Drizzle |
| `pnpm db:migrate` | Applique les migrations |

## Organisation du code

```
src/
  app/            Pages, Server Actions et routes API (interface uniquement)
  modules/        Logique métier, un dossier par module : catalog, inventory, sales, payments,
                  billing, reporting, notifications, customers, identity, fulfillment…
  integrations/   Adaptateurs externes : PawaPay, Twilio, SMTP, Google Cloud Storage
  platform/       Socle : config, base, audit, paramètres, tâches, argent, erreurs, journaux
  worker/         Point d'entrée du worker et traitements des tâches
drizzle/          Migrations SQL versionnées
docker/           Dockerfile, configuration du reverse proxy, conteneur de sauvegarde
tests/            Préparation des tests d'intégration, parcours E2E (tests/e2e)
```

Règles : l'interface n'accède jamais directement à la base (vérifié par le lint) ; les montants sont
des entiers (`bigint`, module `platform/money`) ; aucun adaptateur simulé n'est accepté en production.
