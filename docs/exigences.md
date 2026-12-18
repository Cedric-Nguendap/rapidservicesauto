# Suivi des exigences

États : **à faire** · **en cours** · **testé** (tests automatisés au vert) · **validé** (accepté par le porteur).
Références : § du cahier des charges, lot du plan de développement (architecture §7).

## Lot 1.1 — Socle technique

| ID | Exigence | Réf. | État | Preuve |
|---|---|---|---|---|
| SOC-01 | Monolithe modulaire Next.js + TypeScript strict | §1, §20.1 | testé | `pnpm typecheck`, `pnpm build` |
| SOC-02 | Montants en entiers, sans flottant, arrondi documenté | §2.3 | testé | `platform/money/money.test.ts` |
| SOC-03 | Configuration validée au démarrage ; secrets uniquement côté serveur | §1, §21 | testé | `platform/config/env.test.ts` |
| SOC-04 | Aucun adaptateur simulé en production | §1, §26 | testé | `env.test.ts` (refus de `*_DRIVER=fake`) |
| SOC-05 | Journal d'audit des opérations sensibles, non modifiable | §21, §23-10 | testé | `platform/audit/audit.int.test.ts` |
| SOC-06 | Paramètres métier administrables, sans valeur inventée | §23-13, V4 | testé | `settings/*.test.ts` |
| SOC-07 | Tâches asynchrones fiables, créées dans la transaction métier | §20.7 | testé | `platform/jobs/jobs.int.test.ts` |
| SOC-08 | Journaux structurés, données sensibles masquées | §22 | testé | `platform/logger/logger.test.ts` |
| SOC-09 | En-têtes de sécurité (CSP, nosniff, frame-ancestors, HSTS) | §21 | testé | `tests/e2e/public.spec.ts`, `docs/securite.md` (risque accepté : `unsafe-inline`) |
| SOC-10 | Conteneurisation : image unique, utilisateur non root | V1 | en cours | `docker/Dockerfile` |
| SOC-11 | Déploiement VPS derrière Nginx Proxy Manager (HTTPS), base non exposée, sauvegardes chiffrées | V1, §21 | en cours | `docker-stack.yml`, `.github/workflows/ci.yml`, `docs/deploiement-vps.md` |
| SOC-12 | Procédure de restauration testée | §25 | à faire | À exécuter sur staging avant production |
| SOC-13 | Environnements séparés dev / staging / production | §21 | en cours | `.env.example`, guide de déploiement |
| SOC-14 | Intégration continue : lint, types, tests, image | §1 | en cours | `.github/workflows/ci.yml` (à vérifier au premier push) |
| SOC-15 | Contrôle de santé base + worker | §22 | testé | `platform/health/health.test.ts` |
| SOC-16 | Frontières de modules vérifiées automatiquement | §1, §20.2 | testé | `eslint.config.mjs` |

## Lots suivants

Voir le plan §7 de l'architecture. Chaque lot ajoute ses exigences ici avant de démarrer.
