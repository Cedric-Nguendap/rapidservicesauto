# RAPIDE SERVICES AUTO — Proposition d'architecture (v0.3)

> **Statut :** v0.3 — hébergement sur VPS dédié en conteneurs (remplace Vercel de la v0.2). Aucun code n'a été écrit.
> **Source :** `Cahier_des_charges_Rapide_Services_Auto_pour_IA.md` (v1.0).
> **Date :** 01/12/2026.
> **Convention :** les éléments marqués **[À VALIDER]** dépendent d'une décision métier ou technique listée en §0. Rien dans ce document ne fixe un tarif, une adresse, une taxe, un délai ou une politique commerciale.

---

## Sommaire

0. [Ambiguïtés, informations manquantes et décisions à prendre](#0-ambiguïtés-informations-manquantes-et-décisions-à-prendre)
1. [Architecture technique](#1-architecture-technique)
2. [Découpage des modules](#2-découpage-des-modules)
3. [Modèle de données PostgreSQL](#3-modèle-de-données-postgresql)
4. [Relations entre entités et machines à états](#4-relations-entre-entités-et-machines-à-états)
5. [Parcours utilisateurs](#5-parcours-utilisateurs)
6. [Organisation du projet Next.js](#6-organisation-du-projet-nextjs)
7. [Plan de développement par phases](#7-plan-de-développement-par-phases)
8. [Synthèse des décisions à valider](#8-synthèse-des-décisions-à-valider)

---

## Décisions validées (v0.2) — elles priment sur le reste du document

| # | Décision | Conséquence technique |
|---|---|---|
| V1 | **v0.3 : VPS dédié, application en conteneurs Docker** (remplace Vercel). Google Cloud Storage reste le stockage des images. | Docker Compose sur le VPS : reverse proxy **Caddy** (HTTPS automatique Let's Encrypt), **Next.js** en mode `standalone`, **worker** (même image, autre commande), **PostgreSQL 16** (conteneur, non exposé), **sauvegardes** `pg_dump` planifiées vers un bucket GCS dédié. Le worker permanent permet de revenir à **pg-boss** (§1.8). Secrets dans un fichier `.env` sur le serveur (droits restreints), jamais dans l'image. Détail en §1.3. |
| V2 | **Google Cloud Storage uniquement pour les images.** | Les PDF (devis, factures, reçus) sont **générés à la demande** à partir des données figées en base, pas stockés. Les imports CSV/Excel sont traités en mémoire. Les pièces jointes clients (RDV, devis, « pièce introuvable ») et preuves de livraison sont **limitées aux images**. Deux buckets restent nécessaires : public (catalogue) et privé (photos véhicules, interventions, preuves). |
| V3 | **Produits saisis par l'entreprise** dans le back-office (ou importés par elle). Référentiel véhicules également géré par l'admin. | Aucune base externe. |
| V4 | **« Configurable » = géré par l'administrateur dans son panel** (statuts, zones, frais, horaires, modèles de messages, paramètres…). | Confirme l'approche `site_settings` + tables de référence administrables. Les variables d'environnement ne contiennent que les secrets et l'infrastructure. |
| V5 | **WhatsApp : aucune intégration API.** Un bouton ouvre une discussion WhatsApp (`https://wa.me/<numéro>?text=…`) avec un message prérempli. Numéro configuré par l'admin. | Canal `whatsapp` retiré du centre de notifications, de `provider_configurations`, des consentements et du plan (Phase 3). |
| V6 | **Stock déduit au paiement.** Paiement **en ligne (PawaPay)**, **à la caisse** ou **à la livraison**. | Paiement en ligne : réservation courte pendant le paiement. Paiement caisse (retrait) ou livraison : la commande est confirmée **sans paiement**, le stock reste **réservé** (durée configurable par l'admin) jusqu'à l'encaissement, saisi par le caissier ou le livreur, qui déclenche la sortie de stock. Statut `awaiting_payment_on_pickup` / `awaiting_payment_on_delivery`. Modes activables par l'admin. |
| V7 | **Commande invité activée, téléphone obligatoire** (comme proposé B3). | — |
| V8 | **E-mail : SMTP générique configurable** (SendGrid ou autre via SMTP). | Un seul adaptateur `nodemailer` SMTP. Paramètres SMTP en variables d'environnement. SMS : adaptateur Twilio conservé. |
| V9 | **Pas d'outils de monitoring** (pas de Sentry…). | Journaux structurés `console`, collectés par Docker sur le VPS. Le journal d'audit métier reste obligatoire (§21). |
| V10 | **Nom de domaine dans le fichier d'environnement** (`APP_URL`). | Utilisé pour les liens e-mails/SMS, les URL de callback PawaPay, le CORS GCS, le sitemap. |
| V11 | Pour le reste : **recommandations de la v0.1 acceptées** (Drizzle, Better Auth, variantes = SKU, client indépendant du compte, statuts sur phases fixes, factures activables, français seul, fournisseurs en Phase 1 et bons de commande en Phase 2…). | — |

**Restent ouvertes** (à fournir par l'entreprise, sans bloquer le démarrage) : B5 (taxes/numérotation), B7–B8 (capacité et règles RDV), B13 (zones et tarifs, saisis par l'admin), B15 (retours), durée légale de conservation des documents, opérateurs PawaPay activés, Sender ID SMS au Gabon.

---

## 0. Ambiguïtés, informations manquantes et décisions à prendre

*Section d'origine (v0.1), conservée pour l'historique. Voir les décisions V1–V11 ci-dessus.*

Chaque point indique **la phase qu'il bloque** et, quand c'est possible, **ma recommandation par défaut** (que j'appliquerai si vous la validez).

### 0.1 Incohérences ou zones floues dans le cahier des charges

| # | Constat | Impact | Recommandation |
|---|---|---|---|
| A1 | §20.4 liste une entité **« SKU »** distincte de **Product**, alors que §6.2 fait du SKU un champ du produit, et §6.3 évoque des **variantes**. | Modèle catalogue/stock. | Chaque produit a **au moins une variante** (`product_variants`) qui porte le SKU, le prix, le poids et le stock. Un produit sans déclinaison a une seule variante « par défaut », invisible pour le client. Le stock, le panier, les commandes et les devis référencent toujours une **variante**. |
| A2 | §13 : statuts d'intervention **« configurables »**, mais §23-14 : transitions **contrôlées côté serveur**. Les deux sont contradictoires si l'administrateur peut créer n'importe quel statut. | Moteur d'atelier. | Des **phases système fixes** (réception, diagnostic, attente de validation, attente de pièces, réparation, terminé, prêt, restitué, annulé) pilotent la logique. L'entreprise configure des **statuts affichés** rattachés à une phase, leurs libellés, leur ordre, les transitions autorisées et la notification client. |
| A3 | Les statuts d'intervention « Devis transmis » / « En attente de validation client » doublonnent l'état du **devis**. | Cohérence des données. | Ces statuts sont **déduits** de l'état du devis lié (mise à jour automatique), pas saisis à la main. |
| A4 | Les statuts de commande (§9.3) et de livraison (§11.2) se chevauchent (« Expédiée », « Livrée »). | Deux machines à états liées. | La **livraison** a sa propre machine à états ; certaines transitions de livraison font avancer la commande (ex. `livraison.livrée → commande.livrée`). Voir §4.3. |
| A5 | Phase 1 inclut « Factures / reçus selon règles validées », mais les règles fiscales (§16, §27) ne sont pas fournies. | Livraison du MVP. | En Phase 1 : **reçus de paiement** systématiques. Les **factures** sont activées par un paramètre dès que numérotation, mentions et taxes sont validées. Le code est prêt, la configuration bloque. |
| A6 | Le cahier ne prévoit **que PawaPay** comme moyen de paiement, alors qu'un garage encaisse aussi au comptoir (espèces, TPE, virement), notamment pour les interventions. | Facturation atelier, rapprochement, CA. | Prévoir des **paiements manuels** saisis par un rôle autorisé (espèces, TPE, virement), audités, en plus de PawaPay. **[À VALIDER — B2]** |
| A7 | Un client du garage peut arriver **sans compte en ligne** (client de comptoir), mais le modèle §20.4 rattache le profil client à un `User`. | Modèle client. | Entité **`customers`** indépendante des comptes (`users`). Un client peut exister sans compte, puis être relié à un compte s'il s'inscrit (rapprochement par téléphone/e-mail vérifié). Les commandes invitées créent aussi un `customer`. |
| A8 | « Conversion d'un devis accepté en intervention **ou commande** selon le cas » : le cas « commande » n'est pas décrit. | Module devis. | Deux usages : (1) devis atelier → intervention ; (2) devis de **pièces seules** (ex. demande « je ne trouve pas ma pièce ») → commande payable en ligne. **[À VALIDER — B9]** |
| A9 | Le bouton **« Commander »** sur la fiche produit (§8) n'est pas défini. | UX. | « Acheter maintenant » : ajoute l'article au panier et ouvre directement le checkout. |
| A10 | « Contacter le garage via le canal configuré » (§8) alors que WhatsApp API n'arrive qu'en Phase 3. | MVP. | En Phase 1 : lien **click-to-chat WhatsApp** (`wa.me`) et/ou appel ou formulaire, avec message prérempli (produit + référence). Pas besoin de l'API WhatsApp Business. |
| A11 | Prix promotionnel **sur le produit** (§6.2) **et** moteur de promotions/coupons (§18) : la règle de cumul n'est pas précisée. | Calcul des prix. | Le prix promo produit remplace le prix de base. Les promotions panier et coupons s'appliquent ensuite. Pas de cumul de coupons. Cumul promotion + coupon **non autorisé par défaut** (paramétrable). **[À VALIDER — B12]** |
| A12 | Le nom du fichier logo (« Rapide **Auto Services** ») diffère du nom officiel (« RAPIDE **SERVICES AUTO** »). Le PNG fourni fait 1774×887 px. | Identité. | Utiliser le nom officiel du cahier. Demander le logo **vectoriel (SVG/PDF/AI)** pour le favicon et les factures. |

### 0.2 Questions métier bloquantes ou structurantes

| # | Question | Bloque | Recommandation par défaut |
|---|---|---|---|
| B1 | **Moment de déduction du stock** : à la confirmation du paiement, à la préparation ou au retrait/à l'expédition ? **Durée de réservation** pendant le paiement ? Que faire si un paiement est confirmé **après** expiration de la réservation alors que le stock est parti ? | Phase 1 | Réservation à l'initiation du paiement. Durée configurable, **supérieure au délai d'expiration PawaPay**. Sortie physique du stock à la **confirmation du paiement**. Paiement tardif sans stock → commande « payée, en anomalie de stock », alerte au commercial, choix entre réapprovisionnement et remboursement. |
| B2 | **Moyens de paiement hors PawaPay** : espèces/TPE au comptoir ? **Paiement au retrait** ? **Paiement à la livraison** ? | Phases 1 et 2 | Phase 1 : PawaPay en ligne + encaissements manuels au comptoir (back-office). Paiement à la livraison : désactivé par défaut. |
| B3 | **Commande invité** activée au lancement ? Identifiant principal : **e-mail ou téléphone** ? Au Gabon, beaucoup de clients privilégient le téléphone. | Phase 1 | Commande invité activée, téléphone obligatoire, e-mail facultatif. Compte : e-mail **ou** téléphone, avec code OTP par SMS (coût SMS à prévoir). |
| B4 | **Clients professionnels** (§2.1, « potentiellement ») : tarifs différenciés, paiement à terme, NIF/RCCM sur facture ? | Phase 1 (modèle) / plus tard (fonction) | Le modèle prévoit `customer_type` et les champs société dès la Phase 1. Grilles tarifaires et crédit client plus tard. |
| B5 | **Taxes** : TVA applicable ? Taux ? Prix affichés TTC ou HT ? Mentions légales et **numérotation** des factures (séries, continuité) ? | Facturation | Prix affichés **TTC** en B2C. Taux et mentions à fournir par l'entreprise et son conseil comptable. Numérotation continue par série et par année. |
| B6 | **Référentiel véhicules** : quelle source ? Saisie manuelle, import d'un fichier, base sous licence (ex. TecDoc, coûteuse) ? | Phase 1 (recherche par véhicule) | Démarrage avec un **référentiel interne** administrable et importable (CSV), limité aux marques/modèles courants au Gabon. Compatibilités saisies ou importées avec un statut *vérifiée / à vérifier*. |
| B7 | **Capacité du garage** : nombre de ponts ou postes, de mécaniciens, durée des créneaux, horaires, jours fermés. Une **demande de RDV non confirmée bloque-t-elle** le créneau ? | Phase 2 | Créneaux calculés à partir des horaires, des ressources (ponts/postes) et de la durée des prestations. Seuls les RDV **confirmés** bloquent une ressource. Les demandes en attente sont visibles mais ne bloquent pas. |
| B8 | **Politique d'annulation des RDV** (délai minimum, pénalité ?) et **no-show**. | Phase 2 | Annulation libre jusqu'à N heures avant (N paramétrable). Pas de pénalité. |
| B9 | **Devis** : payants ? Le diagnostic est-il facturé ? Acompte exigé à l'acceptation ? Paiement **partiel** autorisé ? | Phase 2 | Devis gratuit. Diagnostic = prestation facturable classique. Acompte et paiements partiels prévus dans le modèle mais désactivés. |
| B10 | **Pièces d'occasion/reconditionnées** : pièces uniques (quantité 1, photos propres, état détaillé) ? Suivi par numéro de série ? | Phase 1 | Une pièce d'occasion = une variante avec son propre stock (souvent 1). Pas de numéro de série au MVP. |
| B11 | **Variantes** : quels cas réels ? (dimensions de pneus, contenance/viscosité d'huile, côté gauche/droit…) | Phase 1 | Variantes génériques à options libres (`{"Contenance": "5 L"}`). |
| B12 | Règles de **cumul promotions/coupons** (A11). | Phase 1 | Voir A11. |
| B13 | **Livraison** : zones (communes, quartiers), tarifs, délais, livreurs internes ou prestataire, **preuve de livraison** (photo, signature, code OTP remis au client) ? | Phase 1 | Zones et grilles configurables. Livreurs internes (rôle Livreur). Preuve par **code de remise à 4–6 chiffres** envoyé au client + photo facultative. |
| B14 | **Retrait au garage** : vérification du client au comptoir ? | Phase 1 | Code de retrait envoyé par SMS/e-mail, saisi par le personnel. |
| B15 | **Retours et remboursements** : délais, conditions, réintégration en stock, remboursement Mobile Money (selon les capacités PawaPay et de l'opérateur) ou manuel ? | Phase 1 | Flux de retour simple (demande → validation → réintégration éventuelle → avoir → remboursement). Remboursement PawaPay si disponible, sinon remboursement manuel tracé. |
| B16 | **Avis clients** : réservés aux acheteurs vérifiés ? Modération a priori ? | Phase 3 | Achat ou intervention vérifiés uniquement. Modération **a priori**. |
| B17 | **Valorisation du stock** (FIFO, CMP) — le cahier impose qu'elle soit choisie par l'entreprise. | Comptabilité | Chaque mouvement enregistre son **coût unitaire** dès la Phase 1, ce qui permettra d'appliquer FIFO ou CMP sans migration. Le rapport de marge utilise le **CMP** à titre indicatif tant que rien n'est décidé. |
| B18 | **Périmètre comptable** : dépenses, créances, export vers un logiciel comptable (lequel ?) ? | Après Phase 2 | Exports CSV/Excel. Pas de comptabilité générale dans l'application. |
| B19 | **Langues** : français uniquement ? | Phase 1 | Français uniquement, avec une structure i18n prête (textes externalisés). |
| B20 | **Équipement de l'atelier** : les mécaniciens et livreurs utilisent-ils un smartphone, une tablette, un poste fixe ? Quelle connectivité ? | Phase 2 | Écrans mécanicien et livreur **mobile-first**, légers, sans mode hors-ligne au départ. |
| B21 | **Suppression de compte** vs conservation de l'historique commercial (§14.1 et §23-15). | Phase 1 | Suppression = **anonymisation** des données personnelles. Les commandes et factures sont conservées avec un instantané minimal requis par la loi (durée à valider). |
| B22 | **Multi-dépôt** dès le lancement ? | Phase 1 | Modèle multi-emplacements prêt. Un seul emplacement actif (« Garage principal »). |
| B23 | **Volumétrie attendue** (nombre de références, commandes/jour, RDV/jour, utilisateurs back-office). | Dimensionnement | Hypothèse de travail : < 20 000 variantes, < 500 commandes/jour. L'architecture proposée tient largement au-delà. |
| B24 | **Données existantes** à reprendre (fichier Excel de stock, clients, fournisseurs) ? | Phase 1 | Reprise via l'import CSV/Excel du catalogue (§6.3), étendu aux stocks initiaux et aux clients si besoin. |

### 0.3 Questions techniques et d'intégration

| # | Question | Recommandation |
|---|---|---|
| T1 | **Hébergement** non défini (§27). | **Google Cloud** : cohérent avec GCS imposé. Cloud Run + Cloud SQL PostgreSQL + Secret Manager + Cloud Scheduler. Détail en §1.3. |
| T2 | **Région d'hébergement** : pas de région GCP en Afrique centrale. Choix entre `europe-west1/west9` (Belgique/Paris) et `africa-south1` (Johannesburg). La loi gabonaise sur les données personnelles peut encadrer les **transferts hors du pays**. | Mesurer la latence depuis Libreville sur les deux. A priori Europe (les câbles sous-marins du Gabon arrivent en Europe). **Validation juridique requise** (CNPDCP). |
| T3 | **PawaPay** : version d'API (v2), opérateurs effectivement activés au Gabon sur le compte, signature des callbacks activée ou non, support des remboursements par opérateur, délai d'expiration d'un dépôt. | À confirmer sur le compte marchand et la doc officielle. L'application lira la **configuration active** du compte via l'API PawaPay et n'affichera que les opérateurs activés. |
| T4 | **SMS** : Twilio couvre-t-il les opérateurs gabonais avec un **Sender ID alphanumérique** (« RAPIDEAUTO ») ? Un enregistrement préalable est-il nécessaire ? | À tester tôt (Phase 0). Un agrégateur local reste possible derrière l'adaptateur. |
| T5 | **E-mail** : SendGrid ou SMTP ? Domaine d'envoi (SPF/DKIM/DMARC) ? | SendGrid (ou équivalent) avec domaine authentifié. SMTP en solution de secours. |
| T6 | **WhatsApp** : les modèles de messages doivent être **pré-approuvés par Meta**. Fournisseur (API Cloud de Meta directe, Twilio…) ? | Phase 3. L'adaptateur gère une référence de modèle externe. |
| T7 | **Nom de domaine** et adresse e-mail d'expédition. | À fournir. |
| T8 | **Monitoring** : outil accepté (Sentry, Google Cloud Error Reporting) ? | Sentry (erreurs front et back) + Cloud Logging (logs structurés). |

---

## 1. Architecture technique

### 1.1 Principes directeurs

1. **Monolithe modulaire** (§1) : une seule base de code, un seul déploiement web plus un processus *worker*, des modules métier aux frontières strictes, vérifiées par le lint.
2. **Le serveur fait foi** : prix, remises, frais, stocks, statuts et droits sont calculés et contrôlés côté serveur. Le navigateur n'envoie que des **intentions** (« ajouter la variante X, quantité 2 »).
3. **Transactions et idempotence** pour tout ce qui touche à l'argent et au stock.
4. **Adaptateurs** pour toute dépendance externe (PawaPay, Twilio, SendGrid, SMTP, WhatsApp, GCS). Le métier ne connaît que des **ports** (interfaces).
5. **Effets de bord asynchrones fiables** via une *outbox* transactionnelle : un événement métier est écrit dans la même transaction que la donnée, puis traité par le worker.
6. **Traçabilité** : historiques de statuts, journal des mouvements de stock, journal des événements de paiement, journal d'audit.
7. **Aucune simulation en production** : les adaptateurs « fake » n'existent qu'en dev/test, et l'application **refuse de démarrer** en production si un adaptateur fake est configuré.

### 1.2 Stack retenue (proposée)

| Couche | Choix | Justification |
|---|---|---|
| Framework | **Next.js 16 (App Router)** + React 19, TypeScript `strict` | Imposé. Server Components pour les pages publiques rapides, Server Actions pour les mutations internes, Route Handlers pour webhooks et API. |
| Base de données | **PostgreSQL 16** en conteneur sur le VPS (volume persistant, réseau Docker interne uniquement) | Imposé. Extensions : `pg_trgm`, `unaccent`, `citext`, `btree_gist`. Driver `pg` (node-postgres) avec pool de connexions. |
| Accès aux données | **Drizzle ORM** + migrations SQL versionnées (drizzle-kit) | Proche du SQL : verrous (`FOR UPDATE`), contraintes `CHECK`, index partiels, contraintes d'exclusion, colonnes générées. Typage fort. *Alternative : Prisma, moins à l'aise avec ces besoins.* |
| Validation | **Zod** | Schémas partagés entre formulaires, Server Actions, Route Handlers et paramètres (`site_settings`). |
| Authentification | **Better Auth** (sessions en base, cookies `httpOnly`/`Secure`/`SameSite=Lax`) | E-mail + mot de passe, OTP téléphone, **TOTP (MFA) obligatoire pour le personnel**, limitation de débit intégrée, hachage Argon2id/scrypt. Auto-hébergé, sans dépendance SaaS. |
| Autorisation | RBAC maison (`roles`, `permissions`) + **politiques de portée** (mécanicien : ses interventions ; livreur : ses livraisons) | Contrôlé dans chaque cas d'usage serveur, pas seulement dans le routage. |
| UI | **Tailwind CSS v4** + composants **shadcn/ui (Radix)** | Accessibilité (clavier, ARIA) native. Design system aux couleurs RSA. |
| Polices | Rajdhani (titres) + Inter (texte) via `next/font` (auto-hébergées) | Imposé. Pas d'appel à Google Fonts à l'exécution. |
| Formulaires | React Hook Form + Zod | |
| Recherche | **Plein texte PostgreSQL** (`tsvector`, configuration `french` + `unaccent`) + **trigrammes** pour SKU/OEM | Suffisant pour quelques dizaines de milliers de références. Pas d'Elasticsearch au MVP. Port `SearchEngine` pour pouvoir migrer (Meilisearch…) plus tard. |
| Files d'attente / planification | **pg-boss** (file d'attente stockée dans PostgreSQL) + conteneur **worker** permanent | Pas de Redis. Jobs créés dans la même transaction que la donnée métier. Tâches planifiées (cron) intégrées. Voir §1.8. |
| Images | **Google Cloud Storage** (2 buckets, images uniquement) + URL signées V4 ; affichage via `next/image` | Imposé. Voir §1.6. |
| PDF | `@react-pdf/renderer` (reçus, factures, devis) | **Généré à la demande** depuis les données figées en base (non stocké). |
| Import/Export | `exceljs` (xlsx), `papaparse` (csv) | Aperçu, validation ligne à ligne et rapport d'erreurs. |
| E-mails | React Email (modèles) → port `EmailProvider` → adaptateur **SMTP** (`nodemailer`) | Tout fournisseur SMTP (SendGrid, Brevo, Mailgun, serveur de l'hébergeur…). |
| Logs | Journaux JSON sur `console`, collectés par Docker (rotation configurée) | Pas d'outil de monitoring (V9). Identifiant de corrélation par requête. |
| Tests | **Vitest** (unitaires), **Testcontainers PostgreSQL** (intégration), **Playwright** (E2E), **MSW** (simulation HTTP des fournisseurs en test) | Exigé par §1 et §25. |
| Qualité | ESLint (+ `eslint-plugin-boundaries`), Prettier, TypeScript strict, Husky + lint-staged | Frontières de modules vérifiées automatiquement. |
| Paquets | **pnpm** | |
| CI/CD | GitHub Actions : lint, types, tests → images (application, sauvegarde) publiées dans un dépôt privé **Docker Hub** à chaque envoi sur `main` (`sha-<commit>`) ou étiquette `v*` → `docker stack deploy` sur le Swarm du VPS, piloté par SSH depuis la CI (`scripts/stack-deploy.sh`) ; aucun script sur le serveur | Mise à jour sans coupure (start-first) ; retour automatique de Swarm si la nouvelle version n'est pas saine ; retour manuel : relancer le workflow avec une version. |

### 1.3 Infrastructure cible (VPS dédié + conteneurs — validée V1, v0.3)

```mermaid
flowchart LR
  B[Navigateur / mobile]

  APACHE[Nginx Proxy Manager<br/>HTTPS, domaine, relais<br/>vers le port 4210]

  subgraph VPS["VPS dédié — Docker Compose"]
    WEB[web : Next.js standalone<br/>pages, Server Actions, webhooks]
    WRK[worker : même image<br/>pg-boss, tâches planifiées]
    PG[(PostgreSQL 16<br/>volume persistant)]
    BKP[backup : pg_dump planifié]
  end

  subgraph G["Google Cloud Storage"]
    GPUB[(Bucket public<br/>images catalogue)]
    GPRIV[(Bucket privé<br/>photos véhicules / interventions / preuves)]
    GBKP[(Bucket sauvegardes<br/>dumps chiffrés)]
  end

  subgraph Ext["Fournisseurs"]
    PP[PawaPay]
    TW[Twilio SMS]
    SMTP[Serveur SMTP]
  end

  B -- 443 --> APACHE --> WEB
  WEB --> PG
  WRK --> PG
  BKP --> PG
  BKP --> GBKP
  WEB -- URL signées --> GPRIV
  B -- envoi direct via URL signée --> GPUB & GPRIV
  B -- images publiques --> GPUB
  WEB -- initie dépôt --> PP
  PP -- callback --> APACHE
  WRK -- vérifie statut / remboursements --> PP
  WRK --> TW & SMTP
  B -. bouton WhatsApp wa.me .-> WA[(WhatsApp)]
```

**Services Docker Swarm (`docker-stack.yml`)**

| Service | Rôle | Exposé |
|---|---|---|
| Nginx Proxy Manager | Déjà en place : domaine, certificat Let's Encrypt, HSTS, relais avec en-tête secret (`docker/proxy/nginx-proxy-manager.conf`) | 80 / 443 |
| `web` | Migrations (verrou en base) puis `node server.js` (sortie `standalone` de Next.js), healthcheck `/api/health/live` | Port 4210 de l'hôte (3000 dans le conteneur) ; refuse toute requête sans l'en-tête secret du proxy |
| `worker` | Même image, commande `node worker.js` : jobs pg-boss et tâches planifiées | Non |
| `postgres` | PostgreSQL 16, volume nommé, réseau overlay interne | **Non** (jamais exposé sur Internet) |
| `backup` | `pg_dump` quotidien chiffré, copies locales avec rotation et, si configuré, bucket GCS | Non |

Tous les services : `restart: unless-stopped`, rotation des journaux Docker, limites mémoire.

**Ce que le VPS impose de prendre en charge nous-mêmes** (Vercel le faisait pour nous) :
- **Durcissement du serveur** : pare-feu (22, 80, 443 uniquement), SSH par clé uniquement, fail2ban, mises à jour de sécurité automatiques, utilisateur de déploiement sans droits root.
- **Sauvegardes et restauration** : dumps quotidiens hors du serveur (bucket GCS dédié, droits en écriture seule pour le compte de service de sauvegarde) + **test de restauration documenté** (critère §25). Un instantané du disque proposé par l'hébergeur du VPS est un plus.
- **Disponibilité** : un seul serveur = point unique de panne. Acceptable pour le lancement. Si besoin plus tard : base sur un service managé et plusieurs instances `web` derrière un équilibreur de charge.
- **Accès à GCS depuis l'extérieur de Google Cloud** : compte de service dédié avec une **clé JSON** montée en lecture seule dans les conteneurs (`chmod 600`), rôles minimaux par bucket, clé renouvelée périodiquement.

**Environnements** : `dev` local (Docker Compose : PostgreSQL, `fake-gcs-server`, Mailpit) ; **staging** (second projet Compose sur le même VPS ou petit VPS séparé, PawaPay **sandbox**, données fictives étiquetées, sous-domaine dédié) ; **production**. Fichiers `.env`, bases et buckets **distincts** par environnement.

**Dimensionnement indicatif** (à ajuster selon B23) : 4 vCPU, 8 Go de RAM, 80 Go de SSD pour la production avec PostgreSQL sur le même serveur. Le minimum viable est 2 vCPU et 4 Go.

**Région du VPS** : la question juridique sur le transfert des données reste ouverte (T2). Choisir un hébergeur et un pays compatibles avec l'avis obtenu.

### 1.4 Couches logicielles

```
┌────────────────────────────────────────────────────────────────────┐
│  Présentation (app/)                                               │
│  (public) · (auth) · (account) · admin · api/webhooks · api/cron   │
│  Server Components (lecture) · Server Actions (mutations)          │
└──────────────────────────────┬─────────────────────────────────────┘
                               │ appelle uniquement l'API publique des modules
┌──────────────────────────────▼─────────────────────────────────────┐
│  Modules métier (modules/<module>/)                                │
│  application : cas d'usage (contrôle des droits, transactions)     │
│  domain      : règles pures, machines à états, calculs (testables) │
│  infra       : dépôts Drizzle (tables appartenant au module)       │
└───────┬───────────────────────────────┬────────────────────────────┘
        │ ports (interfaces)            │ événements (outbox)
┌───────▼──────────────┐       ┌────────▼───────────────────────────┐
│ integrations/        │       │ platform/                          │
│ pawapay, twilio,     │       │ db, auth, rbac, audit, events,     │
│ sendgrid, smtp,      │       │ jobs (pg-boss), money, errors,     │
│ whatsapp, gcs        │       │ config/env, logger, idempotency    │
└──────────────────────┘       └────────────────────────────────────┘
```

**Règles :**
- `app/` n'importe **jamais** `platform/db` ni un dépôt : uniquement `modules/*/index.ts`.
- Un module ne lit ni n'écrit les **tables d'un autre module** ; il passe par son API publique. Exception documentée : le module `reporting` dispose de requêtes de lecture transverses (lecture seule).
- Les opérations **cœur** (paiement confirmé → commande payée → stock déduit) s'exécutent dans **une seule transaction** par appels synchrones entre modules. Les **effets de bord** (notifications, PDF, miniatures, statistiques) passent par l'outbox puis le worker.
- Tout fichier serveur importe `server-only` : une fuite accidentelle vers le bundle client provoque une erreur de build.

### 1.5 Montants et devises

- Montants stockés en **`bigint` en unité mineure** de la devise. Le **XAF n'a pas de subdivision** (exposant ISO 4217 = 0) : 1 unité = 1 FCFA. Pour l'extension multi-devises, une table `currencies(code, exponent)` donne l'exposant.
- Toujours le couple `(amount, currency)`. Type TypeScript `Money` immuable (opérations entières, arrondi explicite). **Aucun `number` flottant** pour un montant ; les quantités d'heures (main-d'œuvre) sont en `numeric(10,2)` et l'arrondi du produit quantité × prix suit une **règle unique documentée** (arrondi au franc, demi vers le haut **[À VALIDER avec B5]**).
- Taux de taxe en **points de base** (`rate_bps`, 1800 = 18 %), valeurs fournies par l'entreprise.

### 1.6 Stockage Google Cloud Storage

| Bucket | Contenu | Accès |
|---|---|---|
| `rsa-<env>-public` | Images produits, prestations, marques, bannières, blog | Lecture publique. Noms d'objets aléatoires (UUID). Optimisées à l'affichage par `next/image`. |
| `rsa-<env>-private` | Photos de véhicules, photos d'intervention, photos jointes aux demandes et RDV, photos de preuve de livraison | Privé. **URL signées V4 courtes** (≈ 5 min) générées après contrôle des droits. |

**Uniquement des images** (V2) : JPEG, PNG, WebP (HEIC converti côté navigateur si besoin). Taille maximale paramétrable. Les PDF ne sont jamais stockés.

**Flux d'envoi :**
1. Le client demande un envoi (`requestUpload` : contexte, type MIME, taille).
2. Le serveur valide les droits, le type et la taille, crée `media_assets(status = pending_upload)` et renvoie une **URL signée PUT** avec contraintes de type et de taille.
3. Le navigateur envoie directement le fichier à GCS (le serveur Next.js ne relaie pas les binaires).
4. `confirmUpload` : le serveur vérifie l'objet (taille réelle, **signature binaire/magic bytes**), passe le média en `ready` et publie `media.uploaded`.
5. Les miniatures et formats modernes sont produits à l'affichage par `next/image`. Les métadonnées EXIF (dont GPS) sont retirées **côté navigateur** avant l'envoi (recompression canvas), ce qui réduit aussi le poids sur connexion mobile.

Compte de service dédié avec des rôles minimaux par bucket. CORS limité aux origines de l'application. Politique de cycle de vie : suppression des objets `pending_upload` orphelins après 24 h. Conservation des documents comptables **[À VALIDER — durée légale]**.

### 1.7 Paiement PawaPay — conception

- **Port** `PaymentProvider` : `getActiveConfiguration()`, `predictProvider(msisdn)`, `initiateDeposit()`, `getDepositStatus()`, `initiateRefund()`, `getRefundStatus()`, `verifyCallback()`.
- **Identifiant de dépôt généré par nous** (UUID, conformément au modèle PawaPay où le marchand fournit le `depositId`) et enregistré **avant** l'appel : si l'appel expire côté réseau, on interroge le statut avec le même identifiant au lieu de recréer un paiement (pas de double débit).
- **Le callback n'est qu'un déclencheur** : à sa réception, on stocke l'événement brut (`payment_events`, déduplication par clé unique), on vérifie la signature si elle est activée sur le compte, puis on **revérifie systématiquement le statut par l'API PawaPay** avant toute mise à jour. On ne fait jamais confiance au seul contenu du callback ni à la redirection navigateur.
- **Vérifications de secours** : un job interroge les paiements restés `pending` (backoff) jusqu'à un statut final, ce qui couvre la perte d'un callback.
- **Mise à jour à effet unique** : `UPDATE payments SET status='completed' … WHERE id=$1 AND status IN ('submitted','pending')`. Si 0 ligne est modifiée, c'est déjà traité : on ne fait rien de plus (idempotence §23-4).
- **Anti double paiement** : index unique partiel « un seul paiement actif par commande ». Le montant du paiement est **copié depuis la commande côté serveur**.
- **Rapprochement** : job quotidien qui compare nos paiements aux statuts PawaPay (et, à terme, à l'export du portail marchand) et produit une liste d'écarts dans le back-office.
- Les opérateurs proposés au client proviennent de la **configuration active du compte** (mise en cache, rafraîchie régulièrement). Aucun opérateur codé en dur (§10.1).
- *Les noms exacts des endpoints, champs et mécanismes de signature seront vérifiés sur la documentation PawaPay officielle au moment de l'implémentation (T3).*

### 1.8 Tâches asynchrones (worker pg-boss — v0.3)

**Mécanisme :**
1. Un cas d'usage écrit sa donnée **et** crée le job pg-boss **dans la même transaction** (pg-boss accepte la connexion de la transaction en cours).
2. Le conteneur `worker` traite les jobs en continu (délai d'environ une seconde pour les notifications).
3. Les tâches planifiées (tableau ci-dessous) sont déclarées avec le planificateur intégré de pg-boss : pas de cron système.
4. Réessais avec backoff exponentiel. Au-delà de N tentatives, le job passe en échec définitif et apparaît dans le back-office (relance manuelle).
5. Arrêt propre sur `SIGTERM` (fin des jobs en cours) pour que les redéploiements ne perdent rien.

| Job | Déclenchement | Remarques |
|---|---|---|
| `notifications.send` | événement | Clé de déduplication, réessais. |
| `payments.check-pending` | cron, toutes les minutes | Paiements `pending` dont `next_check_at` est dépassé (callback perdu). |
| `payments.reconcile` | cron quotidien | |
| `stock.expire-reservations` | cron, toutes les minutes | `UPDATE … WHERE status='active' AND expires_at < now()` + libération du stock, même transaction. |
| `appointments.reminders` | cron horaire | Rappels paramétrables par l'admin. |
| `reports.refresh` | cron nocturne | Vues matérialisées du tableau de bord. |
| `carts.abandoned` | Phase 3 | Uniquement avec consentement, plafonnement anti-spam. |

pg-boss crée et gère son propre schéma `pgboss` dans la même base : pas de table `jobs` maison (§3.16).

### 1.9 Sécurité (synthèse §21)

- Sessions en base, cookies `httpOnly`/`Secure`/`SameSite`. Protection CSRF native des Server Actions (vérification d'origine) + jeton CSRF sur les Route Handlers à cookie.
- **MFA TOTP obligatoire** pour tous les rôles du personnel. Verrouillage progressif et limitation de débit sur connexion, OTP et formulaires publics (+ Turnstile/reCAPTCHA sur inscription, contact, « pièce introuvable »).
- Le `proxy.ts` (ex-middleware) ne sert qu'au **routage** : la vraie vérification des droits se fait dans chaque cas d'usage (`requirePermission`).
- Contenu riche (descriptions, blog) **assaini** côté serveur (liste blanche HTML).
- Journal d'audit **append-only** : le rôle SQL de l'application n'a que `INSERT/SELECT` sur `audit_logs`.
- Validation au démarrage des variables d'environnement (Zod) : l'application refuse de démarrer si une configuration est invalide.

### 1.10 Performance et cache

- Pages publiques (accueil, catégories, fiches, prestations, blog) : rendu serveur **mis en cache** et invalidé **par tag** lors des modifications back-office (`revalidateTag('product:<id>')`).
- **Prix et disponibilité** affichés : cache court ou portion dynamique (streaming), jamais un stock figé pendant des heures.
- Espace client et back-office : toujours dynamiques, jamais mis en cache partagé (`private, no-store`).
- Pagination par curseur pour les listes longues. Index dédiés à chaque filtre du catalogue.

---

## 2. Découpage des modules

Les 37 modules listés au §20.3 sont regroupés en **18 modules** (contextes métier) pour éviter un découpage trop fin qui multiplierait les dépendances croisées. Chaque module du cahier reste identifiable.

| Module (dossier) | Modules du cahier couverts | Responsabilités | Phase |
|---|---|---|---|
| `identity` | auth, users, roles-permissions | Comptes, sessions, MFA, rôles, permissions, politiques de portée, profils du personnel | 1 |
| `customers` | customers, addresses, vehicles | Fiche client (avec ou sans compte), adresses, **véhicules du client**, consentements, export et anonymisation | 1 |
| `vehicle-catalog` | automotive-brands | Référentiel marques/modèles/motorisations, import | 1 |
| `catalog` | product-categories, products, product-compatibility | Catégories, marques de pièces, produits, variantes (SKU), références OEM, compatibilités, produits associés, import/export, **recherche** | 1 |
| `pricing` | promotions (partie calcul) | **Moteur de prix unique** : prix effectif, promotions, coupons, frais, taxes. Utilisé par panier, commandes, devis, factures. | 1 |
| `inventory` | inventory | Emplacements, stock physique/réservé/disponible, réservations, mouvements, ajustements, inventaires, alertes | 1 |
| `purchasing` | suppliers, purchasing | Fournisseurs, contacts, références fournisseurs, bons de commande, réceptions | 1 (fournisseurs) / 2 (bons de commande) |
| `sales` | cart, orders | Panier (connecté/invité), checkout, commandes, historique de statuts, retours | 1 |
| `payments` | payments, pawapay, refunds | Paiements (PawaPay + manuels), événements, remboursements, rapprochement | 1 |
| `fulfillment` | deliveries | Retrait, zones, grilles tarifaires, livreurs, livraisons, preuves | 1 |
| `garage` | services, appointments | Prestations, horaires, fermetures, ressources, disponibilités, rendez-vous | 2 |
| `workshop` | quotations, interventions | Demandes clients, devis versionnés, interventions, tâches, pièces consommées, temps, médias | 2 |
| `billing` | invoices | Séquences, taxes, factures, avoirs, reçus, PDF | 1 (reçus) / 1-2 (factures) |
| `engagement` | reviews, promotions (administration), favoris, fidélité | Favoris, avis + modération, bannières, administration des promotions et coupons, fidélité (Phase 3) | 1 / 3 |
| `notifications` | notifications, email-provider, sms-provider *(whatsapp-provider retiré, V5)* | Centre de notifications (e-mail SMTP, SMS Twilio), modèles, préférences, envoi, tentatives | 1 |
| `content` | content/blog | Pages légales versionnées et approuvées, FAQ, blog, pages institutionnelles | 1 |
| `media` | media-storage | Cycle de vie des médias, URL signées, traitements | 1 |
| `reporting` | reports | Tableaux de bord, indicateurs, exports | 1 / 2 |
| *(platform)* | audit-logs, settings | Audit, paramètres typés, outbox, jobs, idempotence (socle technique, pas un module métier) | 1 |

**Dépendances autorisées** (sens unique, sans cycle) :

```mermaid
flowchart TD
  identity
  customers --> identity
  vehicle-catalog
  catalog --> vehicle-catalog
  inventory --> catalog
  purchasing --> inventory
  pricing --> catalog
  sales --> pricing & inventory & customers
  payments --> sales
  payments --> billing
  fulfillment --> sales
  billing --> customers
  garage --> customers
  workshop --> garage & inventory & pricing & billing
  engagement --> catalog & customers
  notifications --> customers
  reporting -. lecture seule .-> sales & payments & workshop & inventory
```

*Note : `payments` → `sales` et `billing` : la confirmation d'un paiement appelle `sales.markOrderPaid()` ou `billing.registerPayment()` dans la même transaction. `sales` et `billing` ne dépendent pas de `payments` ; ils réagissent aux événements si nécessaire.*
`notifications`, `media` et `platform` sont utilisés par tous les modules mais ne dépendent d'aucun module métier (ils reçoivent des événements et des identifiants).

---

## 3. Modèle de données PostgreSQL

### 3.1 Conventions

- **Clés primaires** : `uuid` (UUIDv7, ordonné dans le temps, généré par l'application). Tables de journalisation volumineuses : `bigint identity`.
- **Numéros lisibles** séparés de l'identifiant : `CMD-2026-000123`, `RDV-…`, `DEV-…`, `INT-…`, `FAC-…`, générés via `document_sequences` (verrou de ligne → **numérotation continue** pour les factures).
- Toutes les tables : `created_at`, `updated_at timestamptz` (omis ci-dessous).
- **Suppression logique** (`archived_at` / `deleted_at`) pour tout ce qui est référencé par l'historique commercial. Les clés étrangères vers produits, clients et véhicules sont en `ON DELETE RESTRICT`.
- **Instantanés** : commandes, devis et factures recopient libellés, SKU, prix et adresses au moment de l'opération (§23-9, §23-15).
- **Montants** : `bigint`, avec `currency char(3) DEFAULT 'XAF'` au niveau du document.
- **États système** : enums PostgreSQL. **Libellés configurables** : tables de référence.
- **Concurrence** : colonne `version int` (verrou optimiste) sur `orders`, `quotes`, `interventions`, `appointments`.
- Texte insensible à la casse : `citext` (e-mails, codes promo, SKU).

> Notation ci-dessous : `→ table` = clé étrangère ; `U` = unique ; `?` = nullable.

### 3.2 Identité et accès

```text
users                 id, email citext U?, email_verified_at?, phone_e164 U?, phone_verified_at?,
                      password_hash?, display_name, status enum(active, suspended, pending_deletion, anonymized),
                      is_staff bool, mfa_enabled bool, last_login_at?, deleted_at?
                      CHECK (email IS NOT NULL OR phone_e164 IS NOT NULL)
sessions / accounts / verifications / two_factors     (tables gérées par la librairie d'auth)
roles                 id, code U, name, description, is_system bool
permissions           id, code U ('orders.read', 'orders.update_status', 'payments.refund', …), module, description
role_permissions      role_id → roles, permission_id → permissions            PK(role_id, permission_id)
user_roles            user_id → users, role_id → roles, granted_by → users, granted_at   PK(user_id, role_id)
staff_profiles        user_id PK → users, job_title, phone_internal?, is_mechanic bool, is_driver bool, active bool
```

Rôles système prévus : `super_admin`, `admin`, `sales_manager`, `stock_manager`, `garage_manager`, `mechanic`, `accountant`, `driver`, `customer`.
Les **portées** (« uniquement ce qui m'est affecté ») sont exprimées par des permissions dédiées : `interventions.read_assigned` vs `interventions.read_all`.

### 3.3 Clients et véhicules

```text
customers             id, user_id? U → users, type enum(individual, business),
                      first_name, last_name, company_name?, tax_id?, trade_register?,
                      email citext?, phone_e164?, notes_internal?, source enum(web, counter, phone, import),
                      anonymized_at?, archived_at?
                      INDEX(phone_e164), INDEX(email)
addresses             id, customer_id → customers, label, recipient_name, phone_e164,
                      city, district (quartier), landmark (repère), street?, additional_info?,
                      latitude?, longitude?, delivery_zone_id? → delivery_zones, is_default bool, archived_at?
customer_vehicles     id, customer_id → customers,
                      make_id? → vehicle_makes, model_id? → vehicle_models, engine_variant_id? → vehicle_engine_variants,
                      make_text?, model_text?, version_text?,    -- saisie libre si absent du référentiel
                      year smallint?, fuel enum?, displacement_cc int?,
                      registration_plate citext?, vin char(17)?, photo_media_id? → media_assets,
                      nickname?, mileage_last int?, archived_at?
                      U(customer_id, registration_plate) WHERE archived_at IS NULL
consent_records       id bigint, customer_id → customers, purpose enum(terms, privacy, marketing_email,
                      marketing_sms, marketing_whatsapp), granted bool, document_version, source, ip inet?, recorded_at
                      -- append-only ; l'état courant = dernier enregistrement par (customer, purpose)
communication_preferences  customer_id → customers, channel enum(email, sms, whatsapp), category enum(transactional,
                      marketing), enabled bool          PK(customer_id, channel, category)
favorites             customer_id → customers, product_id → products, created_at     PK(customer_id, product_id)
```

### 3.4 Référentiel véhicules

```text
vehicle_makes            id, name, slug U, logo_media_id?, is_active, position
vehicle_models           id, make_id → vehicle_makes, name, slug, is_active          U(make_id, slug)
vehicle_engine_variants  id, model_id → vehicle_models, generation_label?, version_label?,
                         year_from smallint, year_to smallint?, fuel enum(petrol, diesel, hybrid, electric, lpg, other),
                         displacement_cc int?, power_kw int?, engine_code?, is_active
                         INDEX(model_id, year_from, year_to)
```

### 3.5 Catalogue

```text
categories            id, parent_id? → categories, name, slug U, description?, image_media_id?,
                      position int, is_active, archived_at?          -- profondeur max. 3 (contrôle applicatif)
product_brands        id, name, slug U, logo_media_id?, is_active
products              id, name, slug U, short_description, description (HTML assaini),
                      category_id → categories, brand_id? → product_brands,
                      condition enum(new, used, refurbished),
                      warranty_months int?, warranty_text?,
                      specs jsonb  -- [{label, value, unit}]
                      publication_status enum(draft, published, archived), is_featured bool, new_until date?,
                      search_vector tsvector GENERATED (name, marque, description, SKU, OEM via trigger),
                      published_at?, archived_at?
                      INDEX GIN(search_vector), INDEX(category_id, publication_status)
product_variants      id, product_id → products, sku citext U, barcode?, option_values jsonb ({"Contenance":"5 L"}),
                      is_default bool, position,
                      price bigint, sale_price bigint?, sale_starts_at?, sale_ends_at?,
                      availability_mode enum(stock, on_order, unavailable, preorder), lead_time_days int?,
                      low_stock_threshold int?, weight_g int?, length_mm?, width_mm?, height_mm?,
                      archived_at?
                      CHECK (price >= 0), CHECK (sale_price IS NULL OR sale_price < price)
                      INDEX GIN(sku gin_trgm_ops)
product_oem_references id, product_id → products, oem_number, oem_number_normalized (sans espaces/tirets),
                      vehicle_make_id? → vehicle_makes
                      INDEX GIN(oem_number_normalized gin_trgm_ops)
product_images        id, product_id → products, variant_id? → product_variants, media_asset_id → media_assets,
                      alt_text, position, is_primary bool
                      U(product_id) WHERE is_primary
product_relations     product_id → products, related_product_id → products, type enum(related, complementary, substitute),
                      position          PK(product_id, related_product_id, type)
product_compatibilities id, product_id → products,
                      make_id → vehicle_makes, model_id? → vehicle_models, engine_variant_id? → vehicle_engine_variants,
                      year_from smallint?, year_to smallint?, notes?,
                      status enum(verified, unverified), source enum(manufacturer, supplier, oem_match, internal),
                      verified_by? → users, verified_at?
                      INDEX(make_id, model_id, engine_variant_id)
catalog_import_jobs   id, type enum(products, compatibilities, stock, vehicles), file_media_id, status, total_rows,
                      valid_rows, error_rows, report jsonb, created_by, committed_at?
```

> Le badge « Compatible » n'est affiché **que** si une ligne `verified` correspond au véhicule sélectionné. Sinon : « Compatibilité à confirmer » + bouton de demande de vérification (§6.4, §23-12).

### 3.6 Stock

```text
stock_locations       id, code U, name, type enum(warehouse, garage, van), is_default bool, is_active
inventory_items       id, variant_id → product_variants, location_id → stock_locations,
                      qty_on_hand int, qty_reserved int,
                      qty_available int GENERATED ALWAYS AS (qty_on_hand - qty_reserved) STORED,
                      CHECK (qty_on_hand >= 0), CHECK (qty_reserved >= 0), CHECK (qty_reserved <= qty_on_hand)
                      U(variant_id, location_id)
stock_reservations    id, inventory_item_id → inventory_items, quantity int CHECK (>0),
                      source_type enum(order, intervention),
                      order_item_id? → order_items, intervention_part_id? → intervention_parts,
                      status enum(active, consumed, released, expired), expires_at?, released_at?
                      CHECK (num_nonnulls(order_item_id, intervention_part_id) = 1)
                      INDEX(expires_at) WHERE status = 'active'
stock_movements       id bigint, inventory_item_id → inventory_items,
                      type enum(initial, purchase_receipt, sale, intervention_consumption, customer_return,
                                supplier_return, adjustment, transfer_in, transfer_out, count_correction),
                      quantity int (signé, ≠ 0), unit_cost bigint?, qty_on_hand_after int,
                      reference_type, reference_id uuid, reason?, performed_by? → users,
                      idempotency_key U   -- ex. 'order_item:<id>:sale', 'intervention_part:<id>:consume'
                      -- append-only (pas d'UPDATE/DELETE pour le rôle applicatif)
inventory_counts      id, location_id, status enum(draft, counting, validated, cancelled), started_by, validated_by?, validated_at?
inventory_count_lines id, count_id → inventory_counts, variant_id, expected_qty, counted_qty?, movement_id? → stock_movements
stock_transfers       (activé si multi-dépôt) id, from_location_id, to_location_id, status, lignes…
```

**Règle anti-survente** (§9.4) : la réservation est une mise à jour conditionnelle atomique :

```sql
UPDATE inventory_items
   SET qty_reserved = qty_reserved + $qty
 WHERE id = $id AND qty_on_hand - qty_reserved >= $qty
RETURNING id;   -- 0 ligne → stock insuffisant, la transaction échoue proprement
```

Les lignes d'un panier sont traitées **dans un ordre déterministe** (par `inventory_item_id`) pour éviter les interblocages.

### 3.7 Fournisseurs et achats

```text
suppliers             id, code U, name, tax_id?, email?, phone?, address?, payment_terms?, notes?, is_active, archived_at?
supplier_contacts     id, supplier_id → suppliers, name, role?, phone?, email?
supplier_products     supplier_id → suppliers, variant_id → product_variants, supplier_sku?, last_unit_cost bigint?,
                      currency, lead_time_days?, is_preferred bool          PK(supplier_id, variant_id)
purchase_orders       id, number U, supplier_id, location_id, status enum(draft, sent, partially_received, received,
                      cancelled), ordered_at?, expected_at?, currency, total_amount bigint, notes?, created_by, version
purchase_order_lines  id, purchase_order_id → purchase_orders, variant_id, qty_ordered, qty_received, unit_cost bigint
goods_receipts        id, number U, purchase_order_id? → purchase_orders, location_id, received_at, received_by, notes?
goods_receipt_lines   id, goods_receipt_id → goods_receipts, purchase_order_line_id?, variant_id, quantity, unit_cost bigint,
                      stock_movement_id U → stock_movements
```

### 3.8 Panier, commandes, retours

```text
carts                 id, customer_id? → customers, guest_token_hash U?, status enum(active, converted, merged, abandoned),
                      coupon_code citext?, last_activity_at, expires_at?
cart_items            id, cart_id → carts, variant_id → product_variants, quantity int CHECK (>0)   U(cart_id, variant_id)
                      -- aucun prix stocké : recalcul systématique par le module pricing
orders                id, number U, customer_id → customers, status order_status,
                      contact_name, contact_phone, contact_email?,              -- instantané
                      fulfillment_method enum(pickup, delivery),
                      pickup_location_id? → stock_locations, shipping_address jsonb?, delivery_zone_id?,
                      currency, subtotal, discount_total, shipping_total, tax_total, grand_total,
                      amount_paid, amount_refunded,                              -- bigint
                      coupon_id? → coupons, customer_note?, source enum(web, backoffice),
                      guest_access_token_hash?, pickup_code_hash?,
                      placed_at?, paid_at?, completed_at?, cancelled_at?, cancel_reason?, version
                      CHECK (grand_total = subtotal - discount_total + shipping_total + tax_total)
                      INDEX(customer_id, placed_at DESC), INDEX(status, placed_at)
order_items           id, order_id → orders, variant_id → product_variants,
                      product_name, variant_label?, sku,                         -- instantanés
                      unit_price, quantity, discount_amount, tax_rate_bps, tax_amount, line_total,
                      customer_vehicle_id? → customer_vehicles,                  -- historique véhicule (§14.4)
                      qty_returned int DEFAULT 0
order_adjustments     id, order_id, type enum(promotion, coupon, manual), promotion_id?, coupon_id?, label, amount,
                      created_by?
order_status_history  id bigint, order_id, from_status?, to_status, changed_by? → users, actor_type enum(user, system,
                      webhook), reason?, created_at
return_requests       id, number U, order_id, customer_id, status enum(requested, approved, rejected, received, refunded,
                      closed), reason, resolution?, handled_by?
return_request_lines  id, return_request_id, order_item_id, quantity, restock bool, stock_movement_id?
```

### 3.9 Paiements et remboursements

```text
payments              id, reference U ('PAY-2026-…'), method enum(mobile_money_online, cash_counter, cash_on_delivery,
                      card_terminal, bank_transfer, other), provider enum(pawapay, manual),
                      collected_by? → users (caissier ou livreur, paiements manuels),
                      provider_transaction_id U? (depositId PawaPay),
                      order_id? → orders, invoice_id? → invoices,
                      CHECK (num_nonnulls(order_id, invoice_id) = 1),
                      customer_id → customers, amount bigint CHECK (>0), currency,
                      payer_msisdn?, provider_channel? (opérateur, ex. code PawaPay),
                      status enum(initiated, submitted, pending, completed, failed, expired, cancelled),
                      failure_code?, failure_message?, initiated_by? → users (paiement manuel),
                      completed_at?, last_checked_at?, next_check_at?, idempotency_key U, metadata jsonb
                      U(order_id) WHERE status IN ('initiated','submitted','pending')   -- un seul paiement actif
                      INDEX(status, next_check_at)
payment_events        id bigint, payment_id? → payments, provider, kind enum(initiate_request, initiate_response,
                      callback, status_check, reconciliation, refund_callback),
                      provider_status?, payload jsonb (expurgé), signature_valid bool?, dedupe_key U,
                      received_at, processed_at?, processing_error?
refunds               id, reference U, payment_id → payments, provider_refund_id U?, amount bigint, currency,
                      status enum(requested, approved, submitted, completed, failed, rejected), reason,
                      requested_by, approved_by?, credit_note_id? → credit_notes, return_request_id?
payment_reconciliations id, provider, period_start, period_end, status, summary jsonb, created_by
reconciliation_items  id, reconciliation_id, payment_id?, provider_reference?, issue enum(missing_local, missing_provider,
                      amount_mismatch, status_mismatch), resolved_at?, resolved_by?, note?
```

### 3.10 Livraison

```text
delivery_zones        id, name, description?, areas jsonb (communes/quartiers), is_active, position
delivery_rate_rules   id, zone_id → delivery_zones, rule_type enum(flat, by_weight, by_order_amount),
                      min_weight_g?, max_weight_g?, min_amount?, max_amount?, fee bigint,
                      free_above_amount bigint?, priority int, is_active, valid_from?, valid_to?
deliveries            id, order_id U → orders, zone_id?, driver_user_id? → users,
                      status enum(to_prepare, ready, assigned, in_transit, delivered, failed, returned),
                      scheduled_for?, delivered_at?, recipient_name?, proof_type enum(code, photo, signature)?,
                      proof_media_id? → media_assets, handover_code_hash?, failure_reason?, attempt_count int
delivery_status_history id bigint, delivery_id, from_status?, to_status, changed_by?, note?, latitude?, longitude?, created_at
```

### 3.11 Garage : prestations et rendez-vous (Phase 2)

```text
garage_services       id, name, slug U, short_description, description, pricing_type enum(fixed, indicative, on_quote),
                      price bigint?, duration_minutes int?, conditions?, bookable_online bool,
                      required_resource_type?, is_active, position, archived_at?
garage_service_images id, service_id, media_asset_id, alt_text, position
business_hours        id, location_id → stock_locations, weekday smallint (1-7), opens_at time, closes_at time
closures              id, location_id, starts_at, ends_at, reason
garage_resources      id, location_id, name ('Pont 1'), type enum(lift, diagnostic_station, alignment_bench, generic), is_active
appointments          id, number U, customer_id → customers, customer_vehicle_id? → customer_vehicles,
                      status appointment_status,
                      requested_start, requested_end, confirmed_start?, confirmed_end?, proposed_start?, proposed_end?,
                      resource_id? → garage_resources, problem_description?, internal_notes?,
                      cancellation_reason?, source enum(web, phone, counter), version
                      EXCLUDE USING gist (resource_id WITH =, tstzrange(confirmed_start, confirmed_end) WITH &&)
                        WHERE (status IN ('confirmed','checked_in'))             -- anti double réservation (BDD)
appointment_services  appointment_id → appointments, service_id → garage_services     PK(...)
appointment_attachments appointment_id, media_asset_id
appointment_status_history id bigint, appointment_id, from_status?, to_status, changed_by?, note?, created_at
```

### 3.12 Demandes, devis, interventions (Phase 2 ; demandes dès la Phase 1)

```text
customer_requests     id, number U, type enum(quote, part_not_found, product_confirmation, contact),
                      customer_id? → customers, contact_name, contact_phone, contact_email?,
                      customer_vehicle_id?, vehicle_text?, product_id?, subject, description,
                      status enum(new, in_review, answered, converted, closed), assigned_to? → users,
                      converted_quote_id?, converted_order_id?
customer_request_attachments  request_id, media_asset_id
customer_request_messages     id, request_id, author_user_id?, from_customer bool, body, created_at

quotes                id, number U, customer_id, customer_vehicle_id?, request_id?, appointment_id?,
                      kind enum(workshop, parts_only),
                      status enum(draft, sent, accepted, rejected, expired, cancelled, converted),
                      current_revision_id? → quote_revisions, accepted_revision_id? → quote_revisions,
                      created_by, version
quote_revisions       id, quote_id → quotes, revision_number int, valid_until date,
                      currency, subtotal_labor, subtotal_parts, subtotal_fees, discount_total, tax_total, grand_total,
                      notes_to_customer?, sent_at?, frozen_at?, pdf_media_id?
                      U(quote_id, revision_number)
                      -- une révision envoyée est figée (trigger interdisant l'UPDATE si frozen_at non nul)
quote_lines           id, revision_id → quote_revisions, line_type enum(labor, part, fee, discount),
                      service_id?, variant_id?, description, quantity numeric(10,2), unit_price bigint,
                      tax_rate_bps int, line_total bigint, position
quote_decisions       id, quote_id, revision_id, decision enum(accepted, rejected), channel enum(online, counter, phone),
                      decided_by_user_id?, recorded_by_staff_id?, comment?, ip?, decided_at

intervention_statuses id, code U, label, phase intervention_phase, position, color?, is_active,
                      notify_customer bool, customer_visible_label
intervention_status_transitions  from_status_id, to_status_id, required_permission?    PK(from, to)
interventions         id, number U, customer_id, customer_vehicle_id, appointment_id?, quote_id?, accepted_revision_id?,
                      status_id → intervention_statuses, mileage_in int?, checked_in_at?, estimated_completion_at?,
                      completed_at?, released_at?, reported_problem, diagnosis?, work_to_do?, observations?,
                      internal_notes?, invoice_id? → invoices, version
intervention_assignments  intervention_id, mechanic_user_id → users, role enum(lead, assistant), assigned_by, assigned_at
                          PK(intervention_id, mechanic_user_id)
intervention_tasks    id, intervention_id, service_id?, description, status enum(todo, in_progress, done, cancelled),
                      assigned_to?, position, completed_at?
intervention_parts    id, intervention_id, variant_id, quantity int,
                      status enum(planned, reserved, consumed, returned, cancelled),
                      unit_price bigint (prix facturé), unit_cost bigint?,
                      reservation_id? → stock_reservations,
                      consume_movement_id U? → stock_movements, return_movement_id U? → stock_movements,
                      added_by, consumed_by?, consumed_at?
intervention_time_entries id, intervention_id, task_id?, mechanic_user_id, started_at, ended_at?, duration_minutes int?,
                      billable bool, note?
intervention_fees     id, intervention_id, label, amount bigint, tax_rate_bps
intervention_media    id, intervention_id, media_asset_id, phase enum(before, during, after, diagnosis), caption?,
                      visible_to_customer bool, uploaded_by
intervention_notes    id, intervention_id, author_id, body, visibility enum(internal, customer), created_at
intervention_status_history id bigint, intervention_id, from_status_id?, to_status_id, changed_by?, note?, created_at
maintenance_reminders (Phase 3) id, customer_vehicle_id, type, due_date?, due_mileage?, status, source_intervention_id?
```

### 3.13 Facturation

```text
currencies            code char(3) PK, exponent smallint, name           -- ('XAF', 0)
tax_rates             id, code U, label, rate_bps int, valid_from date, valid_to date?, is_active   -- valeurs fournies par l'entreprise
document_sequences    id, series_code U ('INV-PARTS-2026'), prefix, next_value bigint   -- verrou FOR UPDATE → continuité
invoices              id, number U? (attribué à l'émission), type enum(parts_sale, service),
                      status enum(draft, issued, partially_paid, paid, cancelled),
                      customer_id, billing_snapshot jsonb (nom, adresse, NIF…), order_id? U, intervention_id? U,
                      currency, subtotal, discount_total, tax_total, grand_total, amount_paid,
                      issued_at?, due_at?, issued_by?, legal_mentions_snapshot jsonb?, pdf_media_id?
                      -- immuable après émission (trigger) ; correction uniquement par avoir
invoice_lines         id, invoice_id, line_type enum(part, labor, fee, discount, shipping), description, sku?,
                      variant_id?, service_id?, quantity numeric(10,2), unit_price, discount_amount, tax_rate_bps,
                      tax_amount, line_total, revenue_category enum(parts, services, shipping, other)   -- §16 séparation CA
credit_notes          id, number U, invoice_id, reason, currency, total_amount, tax_total, status, issued_at?, issued_by,
                      pdf_media_id?
credit_note_lines     id, credit_note_id, invoice_line_id?, description, quantity, unit_price, tax_rate_bps, line_total
receipts              id, number U, payment_id U → payments, issued_at, pdf_media_id?
```

### 3.14 Marketing, contenu

```text
promotions            id, name, type enum(percentage, fixed_amount, free_shipping), value int,
                      scope enum(all, category, brand, product, variant), min_order_amount?, max_discount_amount?,
                      starts_at, ends_at?, stackable bool, priority int, is_active
promotion_targets     promotion_id, target_type, target_id          PK(promotion_id, target_type, target_id)
coupons               id, code citext U, promotion_id → promotions, usage_limit_total?, usage_limit_per_customer?,
                      used_count int, starts_at?, ends_at?, is_active
coupon_redemptions    id, coupon_id, order_id U, customer_id, amount, redeemed_at
reviews               id, product_id?, service_id?, customer_id, order_item_id?, intervention_id?,
                      rating smallint CHECK (1..5), title?, body, status enum(pending, approved, rejected),
                      moderated_by?, moderated_at?, rejection_reason?
banners               id, title, subtitle?, image_media_id, link_url?, cta_label?, position, starts_at?, ends_at?, is_active
content_pages         id, slug U, title, type enum(legal, info), status enum(draft, pending_approval, published),
                      published_version_id? → content_page_versions
content_page_versions id, page_id, body, version int, created_by, approved_by?, approved_at?
faq_items             id, category, question, answer, position, is_active
blog_categories / blog_posts   id, slug U, title, excerpt, body, cover_media_id?, author_id, status, published_at?
loyalty_accounts / loyalty_transactions        (Phase 3)
```

### 3.15 Notifications

```text
notification_templates  id, event_code, channel enum(email, sms), locale, category enum(transactional,
                        security, marketing), subject?, body, version int, is_active
                        U(event_code, channel, locale) WHERE is_active
provider_configurations id, channel enum(email, sms), provider_code ('smtp','twilio'), environment,
                        settings jsonb (non secret : sender ID, nom/adresse d'expéditeur…), is_active, updated_by
                        -- identifiants SMTP/Twilio : variables d'environnement uniquement
                        U(channel, environment) WHERE is_active        -- un seul fournisseur actif par canal
notifications           id, event_code, category, channel, customer_id?, user_id?, recipient (e-mail/téléphone),
                        template_id?, payload jsonb, dedupe_key U,
                        status enum(queued, sending, sent, delivered, failed, skipped, cancelled), skip_reason?,
                        related_type?, related_id?, scheduled_at?, sent_at?
notification_attempts   id bigint, notification_id, provider_code, attempt_number, status, provider_message_id?,
                        error_code?, error_message?, requested_at, responded_at?
```

`dedupe_key` = `event_code:entity_id:channel[:discriminant]` → une même notification n'est jamais envoyée deux fois (§17.4). Une notification `marketing` est `skipped` si le consentement courant est absent.

### 3.16 Socle technique

```text
media_assets          id, bucket, object_key U, visibility enum(public, private), mime_type, size_bytes,
                      width?, height?, checksum_sha256?, original_filename?, status enum(pending_upload, ready,
                      rejected, deleted), owner_user_id?, context_type, context_id?, deleted_at?
media_variants        id, media_asset_id, variant enum(thumb, sm, md, lg), object_key U, format, width, height, size_bytes
audit_logs            id bigint, occurred_at, actor_user_id?, actor_type enum(user, system, webhook, job),
                      action ('order.status_changed'), entity_type, entity_id, changes jsonb ({before, after}),
                      ip inet?, user_agent?, request_id?
                      INDEX(entity_type, entity_id, occurred_at), INDEX(actor_user_id, occurred_at)
                      -- partitionnement mensuel quand le volume le justifiera
site_settings         key PK, value jsonb, updated_by, updated_at   -- chaque clé validée par un schéma Zod
-- schéma « pgboss » créé et géré par pg-boss (files d'attente et tâches planifiées)
idempotency_keys      key, scope, request_hash, response jsonb?, created_at, expires_at    PK(scope, key)
rate_limits           key, window_start, count       PK(key, window_start)
```

Exemples de `site_settings` : `checkout.guest_enabled`, `fulfillment.pickup_enabled`, `fulfillment.delivery_enabled`, `stock.reservation_ttl_minutes`, `orders.cancel_unpaid_after_minutes`, `appointments.min_notice_hours`, `billing.invoices_enabled`, `pricing.coupon_stacking`, `reviews.require_verified_purchase`. **Aucune valeur métier n'est pré-remplie en production** : l'écran de paramétrage signale les paramètres non renseignés.

---

## 4. Relations entre entités et machines à états

### 4.1 Diagramme entité-relation — commerce

```mermaid
erDiagram
  USERS ||--o| CUSTOMERS : "compte (optionnel)"
  USERS ||--o{ USER_ROLES : ""
  ROLES ||--o{ USER_ROLES : ""
  ROLES ||--o{ ROLE_PERMISSIONS : ""
  PERMISSIONS ||--o{ ROLE_PERMISSIONS : ""
  CUSTOMERS ||--o{ ADDRESSES : ""
  CUSTOMERS ||--o{ CUSTOMER_VEHICLES : ""
  CUSTOMERS ||--o{ CARTS : ""
  CUSTOMERS ||--o{ ORDERS : ""
  VEHICLE_MAKES ||--o{ VEHICLE_MODELS : ""
  VEHICLE_MODELS ||--o{ VEHICLE_ENGINE_VARIANTS : ""
  CUSTOMER_VEHICLES }o--o| VEHICLE_ENGINE_VARIANTS : "réf. (optionnelle)"
  CATEGORIES ||--o{ CATEGORIES : "parent"
  CATEGORIES ||--o{ PRODUCTS : ""
  PRODUCT_BRANDS ||--o{ PRODUCTS : ""
  PRODUCTS ||--|{ PRODUCT_VARIANTS : "≥1 (SKU)"
  PRODUCTS ||--o{ PRODUCT_IMAGES : ""
  PRODUCTS ||--o{ PRODUCT_OEM_REFERENCES : ""
  PRODUCTS ||--o{ PRODUCT_COMPATIBILITIES : ""
  VEHICLE_MAKES ||--o{ PRODUCT_COMPATIBILITIES : ""
  PRODUCT_VARIANTS ||--o{ INVENTORY_ITEMS : ""
  STOCK_LOCATIONS ||--o{ INVENTORY_ITEMS : ""
  INVENTORY_ITEMS ||--o{ STOCK_MOVEMENTS : ""
  INVENTORY_ITEMS ||--o{ STOCK_RESERVATIONS : ""
  CARTS ||--o{ CART_ITEMS : ""
  PRODUCT_VARIANTS ||--o{ CART_ITEMS : ""
  ORDERS ||--|{ ORDER_ITEMS : ""
  ORDER_ITEMS }o--|| PRODUCT_VARIANTS : ""
  ORDER_ITEMS ||--o{ STOCK_RESERVATIONS : ""
  ORDERS ||--o{ ORDER_STATUS_HISTORY : ""
  ORDERS ||--o{ PAYMENTS : ""
  PAYMENTS ||--o{ PAYMENT_EVENTS : ""
  PAYMENTS ||--o{ REFUNDS : ""
  PAYMENTS ||--o| RECEIPTS : ""
  ORDERS ||--o| DELIVERIES : ""
  DELIVERY_ZONES ||--o{ DELIVERIES : ""
  DELIVERY_ZONES ||--o{ DELIVERY_RATE_RULES : ""
  ORDERS ||--o| INVOICES : ""
  INVOICES ||--|{ INVOICE_LINES : ""
  INVOICES ||--o{ CREDIT_NOTES : ""
  SUPPLIERS ||--o{ PURCHASE_ORDERS : ""
  PURCHASE_ORDERS ||--|{ PURCHASE_ORDER_LINES : ""
  GOODS_RECEIPTS ||--|{ GOODS_RECEIPT_LINES : ""
  GOODS_RECEIPT_LINES ||--|| STOCK_MOVEMENTS : ""
```

### 4.2 Diagramme entité-relation — garage

```mermaid
erDiagram
  CUSTOMERS ||--o{ APPOINTMENTS : ""
  CUSTOMER_VEHICLES ||--o{ APPOINTMENTS : ""
  APPOINTMENTS }o--o{ GARAGE_SERVICES : "appointment_services"
  GARAGE_RESOURCES ||--o{ APPOINTMENTS : "ressource réservée"
  CUSTOMERS ||--o{ CUSTOMER_REQUESTS : ""
  CUSTOMER_REQUESTS ||--o| QUOTES : "qualifiée en"
  QUOTES ||--|{ QUOTE_REVISIONS : "versions"
  QUOTE_REVISIONS ||--|{ QUOTE_LINES : ""
  QUOTES ||--o{ QUOTE_DECISIONS : ""
  APPOINTMENTS ||--o| INTERVENTIONS : ""
  QUOTES ||--o| INTERVENTIONS : "devis accepté"
  CUSTOMER_VEHICLES ||--o{ INTERVENTIONS : ""
  INTERVENTION_STATUSES ||--o{ INTERVENTIONS : ""
  INTERVENTIONS ||--o{ INTERVENTION_ASSIGNMENTS : ""
  USERS ||--o{ INTERVENTION_ASSIGNMENTS : "mécanicien"
  INTERVENTIONS ||--o{ INTERVENTION_TASKS : ""
  INTERVENTIONS ||--o{ INTERVENTION_PARTS : ""
  INTERVENTION_PARTS }o--|| PRODUCT_VARIANTS : ""
  INTERVENTION_PARTS ||--o| STOCK_RESERVATIONS : ""
  INTERVENTION_PARTS ||--o| STOCK_MOVEMENTS : "consommation"
  INTERVENTIONS ||--o{ INTERVENTION_TIME_ENTRIES : ""
  INTERVENTIONS ||--o{ INTERVENTION_MEDIA : ""
  INTERVENTIONS ||--o{ INTERVENTION_STATUS_HISTORY : ""
  INTERVENTIONS ||--o| INVOICES : ""
  INVOICES ||--o{ PAYMENTS : ""
```

**Historique automobile (§14.4)** : vue `vehicle_history` = union des `interventions` (avec factures) et des `order_items` liés au véhicule, triée par date. Aucune duplication de données.

### 4.3 Machine à états — commande

*v0.2 — paiement à la caisse ou à la livraison (V6) : `[*] → confirmed_unpaid` (stock **réservé**, durée configurable) → `preparing` → `ready_for_pickup` / `shipped` → encaissement saisi par le caissier/livreur → `paid` (stock **sorti**) → `completed`. Si la réservation expire ou si le client ne se présente pas → `cancelled` (stock libéré).*

```mermaid
stateDiagram-v2
  [*] --> pending_payment : checkout validé (paiement en ligne)
  pending_payment --> payment_in_progress : paiement initié (réservation stock)
  payment_in_progress --> paid : paiement confirmé (vérifié)
  payment_in_progress --> pending_payment : échec / expiration (réservation libérée)
  pending_payment --> cancelled : abandon / délai dépassé / annulation
  paid --> preparing
  preparing --> ready_for_pickup : retrait
  preparing --> shipped : livraison (livraison.in_transit)
  ready_for_pickup --> completed : retrait confirmé (code)
  shipped --> completed : livraison.delivered
  shipped --> preparing : livraison.returned
  paid --> refund_pending : annulation après paiement
  preparing --> refund_pending
  completed --> refund_pending : retour validé
  refund_pending --> partially_refunded
  refund_pending --> refunded
  partially_refunded --> refund_pending
```

Chaque transition est une **fonction de domaine** (`transition(order, event, actor)`) qui vérifie la transition, les droits et les préconditions, écrit `order_status_history`, `audit_logs` et un `outbox_event`. Toute modification manuelle d'une commande payée exige un motif (audit).

### 4.4 Machines à états — paiement, rendez-vous, devis, intervention

| Entité | États | Points clés |
|---|---|---|
| **Paiement** | `initiated → submitted → pending → completed \| failed \| expired \| cancelled` | Seul `completed` déclenche « commande payée ». États finaux immuables. |
| **Livraison** | `to_prepare → ready → assigned → in_transit → delivered \| failed → (assigned \| returned)` | `delivered` exige une preuve si le paramètre l'impose. |
| **Rendez-vous** | `requested → confirmed \| reschedule_proposed \| declined`, `reschedule_proposed → confirmed \| cancelled_by_customer`, `confirmed → checked_in → completed`, `confirmed → no_show \| cancelled_*` | La contrainte d'exclusion ne s'applique qu'aux `confirmed/checked_in`. |
| **Devis** | `draft → sent → accepted \| rejected \| expired`, `sent → draft (nouvelle révision)`, `accepted → converted` | Accepter fige `accepted_revision_id` (§23-9). Une modification crée une **nouvelle révision**. |
| **Intervention** | Statuts configurables, rattachés aux **phases** : `intake → diagnosis → awaiting_approval → awaiting_parts → in_progress → done → ready → released` (+ `cancelled`) | Transitions autorisées configurables, mais la sortie de `awaiting_approval` exige un devis accepté (sauf droit spécial), et `released` exige une facture émise ou une dérogation tracée. |

### 4.5 Règles d'intégrité clés (récapitulatif §23)

| Règle | Mécanisme |
|---|---|
| §23-1/2 Montants recalculés serveur | Module `pricing` unique ; les entrées client ne contiennent aucun prix. |
| §23-3/5 Payée seulement après confirmation | Statut mis à jour uniquement par `payments.confirm()` après revérification PawaPay. |
| §23-4 Webhook idempotent | `payment_events.dedupe_key U` + mise à jour conditionnelle. |
| §23-6 Stock disponible avec réservations | `qty_available` générée + `CHECK` + `UPDATE` conditionnel. |
| §23-7 Mouvements historisés | `stock_movements` append-only, seule voie de modification de `qty_on_hand`. |
| §23-8 Pièce liée à l'intervention | `intervention_parts` + `idempotency_key` du mouvement → pas de double déduction. |
| §23-9 Devis accepté figé | `quote_revisions.frozen_at` + trigger. |
| §23-10 Traçabilité | `audit_logs` + historiques de statuts. |
| §23-11 Marketing séparé | `category` sur modèles/notifications + consentement vérifié à l'envoi. |
| §23-12 Compatibilité certaine si validée | `product_compatibilities.status`. |
| §23-15 Pas de suppression d'historique | Suppression logique, `ON DELETE RESTRICT`, anonymisation. |

---

## 5. Parcours utilisateurs

### 5.1 Visiteur / client — achat d'une pièce (critique)

1. **Trouver** : recherche texte (nom, SKU, OEM), navigation par catégorie, ou **sélecteur de véhicule** (marque → modèle → année → motorisation, mémorisé en cookie, ou véhicule du garage personnel).
2. **Fiche produit** : galerie, prix (promo), disponibilité explicite, badge de compatibilité (*vérifiée* / *à confirmer*), garantie, retrait/livraison, quantité → **Ajouter au panier** / **Commander** / **Favori** / **Demander confirmation** (WhatsApp click-to-chat ou formulaire).
3. **Panier** : recalcul serveur à chaque modification, code promo, alertes « prix modifié » ou « stock insuffisant ».
4. **Checkout** (une page en étapes repliables, optimisée mobile) :
   identification (connexion, création de compte ou invité) → coordonnées → mode de réception (retrait / livraison + zone et adresse) → frais calculés → **récapitulatif** → choix de l'opérateur Mobile Money + numéro.
5. **Paiement** : le serveur revalide prix et stock, crée la commande `pending_payment`, **réserve le stock**, initie le dépôt PawaPay → écran d'attente (« Validez le paiement sur votre téléphone ») qui interroge **notre** serveur (polling court) et non PawaPay.
6. **Résultat** : succès (confirmé côté serveur) → page de confirmation + SMS/e-mail ; échec/expiration → message clair, possibilité de réessayer (nouveau paiement, même commande).
7. **Suivi** : espace client, ou lien sécurisé « suivre ma commande » (numéro + téléphone + code OTP) pour un invité.

```mermaid
sequenceDiagram
  autonumber
  actor C as Client
  participant W as Next.js (Server Action)
  participant DB as PostgreSQL
  participant P as PawaPay
  participant K as Worker

  C->>W: Payer (opérateur, MSISDN)
  W->>DB: TX : recalcul prix, création commande, réservation stock, paiement(initiated, depositId)
  W->>P: Initier dépôt (depositId, montant serveur)
  P-->>W: ACCEPTED / REJECTED
  W->>DB: paiement → submitted (ou failed + libération stock)
  W-->>C: Écran d'attente
  C->>P: Validation PIN sur téléphone (parcours opérateur)
  P->>W: Callback (webhook)
  W->>DB: payment_event (dedupe) ; job « vérifier paiement »
  K->>P: GET statut du dépôt (revérification)
  P-->>K: COMPLETED
  K->>DB: TX : paiement completed (conditionnel), commande paid, stock sorti, outbox(order.paid)
  K-->>C: SMS / e-mail de confirmation (via notifications)
  loop toutes les 2-3 s
    C->>W: statut de ma commande ?
    W-->>C: paid ✔
  end
  Note over K,P: Si aucun callback : job check-pending interroge PawaPay jusqu'au statut final
```

### 5.2 Client — « Je ne trouve pas ma pièce »
Formulaire (description, véhicule, photos) → `customer_requests(type=part_not_found)` → notification au service commercial → réponse par messages → éventuellement **devis pièces** (`quotes.kind=parts_only`) que le client accepte et **paie en ligne** (conversion en commande).

### 5.3 Client — rendez-vous garage (Phase 2)
Choix prestation(s) → véhicule (enregistré ou saisi) → calendrier des **créneaux disponibles** (calculés : horaires − fermetures − ressources occupées) → description + pièces jointes → demande `requested` → le garage **confirme**, **refuse** ou **propose un autre créneau** → le client accepte la proposition → rappels → jour J : `checked_in` → création de l'intervention.

### 5.4 Client — devis → intervention → facture (Phase 2)
Demande de devis (ou diagnostic en atelier) → le responsable garage construit le devis (main-d'œuvre, pièces du catalogue avec stock visible, frais, taxes) → envoi (PDF + lien) → le client **accepte/refuse en ligne** (ou au comptoir, saisi par le personnel) → intervention créée depuis la révision acceptée, pièces **réservées** → suivi des statuts visible dans l'espace client → facture → paiement (PawaPay via lien de paiement, ou comptoir) → véhicule restitué → historique véhicule mis à jour.

### 5.5 Responsable garage
Tableau de bord du jour (RDV, véhicules présents, interventions par phase, pièces en attente) → planning par ressource (vue jour/semaine) → traitement des demandes de RDV → affectation des mécaniciens → devis → suivi → facturation.

### 5.6 Mécanicien (mobile-first)
Liste « Mes interventions » → fiche : véhicule, problème, devis accepté, tâches → saisie **diagnostic**, **notes**, **photos avant/après** (envoi direct GCS), **temps passé** (démarrer/arrêter), **pièces utilisées** (recherche SKU/scan code-barres plus tard) → changement d'étape selon ses droits. Il ne voit ni les prix d'achat ni les autres interventions.

### 5.7 Gestionnaire de stock
Alertes de seuil → bon de commande fournisseur → réception (partielle/totale) → mouvements `purchase_receipt` avec coût unitaire → ajustements motivés → inventaire (comptage, écarts, validation) → historique filtrable.

### 5.8 Responsable commercial
Création produit (images GCS, variantes, compatibilités, OEM) ou **import CSV/Excel** (aperçu → erreurs ligne par ligne → validation) → promotions et coupons → traitement des commandes (préparation, prêt au retrait, attribution livreur) → demandes clients.

### 5.9 Livreur (mobile-first)
« Mes livraisons du jour » → adresse + repère + téléphone client (appel en un clic) → `in_transit` → remise : **saisie du code client** et/ou photo → `delivered` ; ou `failed` avec motif.

### 5.10 Comptable
Ventes et encaissements par période, séparation pièces/prestations, paiements par statut et opérateur, remboursements, avoirs, **écarts de rapprochement PawaPay**, exports CSV/Excel/PDF. Lecture seule sauf droits explicites.

### 5.11 Super administrateur
Utilisateurs et rôles, matrice des permissions, paramètres métier (avec indicateur « non renseigné »), fournisseurs de notifications et modèles, pages légales (brouillon → validation → publication), journal d'audit.

---

## 6. Organisation du projet Next.js

```text
rapide-services-auto/
├─ docs/                          # architecture, ADR, exigences, guides
│  ├─ 01-proposition-architecture.md
│  ├─ adr/                        # Architecture Decision Records (1 fichier par décision)
│  └─ exigences.md                # matrice de traçabilité : à faire / en cours / testé / validé
├─ drizzle/                       # migrations SQL générées et relues
├─ public/                        # favicon, logo SVG
├─ scripts/                       # seed dev (données marquées FICTIVES), import, outils
├─ src/
│  ├─ app/
│  │  ├─ (public)/                # Interface publique — layout site
│  │  │  ├─ page.tsx                          # Accueil
│  │  │  ├─ boutique/                         # catalogue + filtres
│  │  │  ├─ categories/[...slug]/
│  │  │  ├─ marques/[slug]/                   # marques de pièces
│  │  │  ├─ vehicules/[make]/[model]/         # recherche par véhicule
│  │  │  ├─ produits/[slug]/
│  │  │  ├─ recherche/
│  │  │  ├─ panier/
│  │  │  ├─ commande/                         # checkout
│  │  │  ├─ commande/[number]/paiement/       # attente / résultat paiement
│  │  │  ├─ suivi-commande/
│  │  │  ├─ services/  services/[slug]/
│  │  │  ├─ rendez-vous/  devis/  piece-introuvable/
│  │  │  ├─ blog/  blog/[slug]/
│  │  │  ├─ a-propos/  contact/  faq/
│  │  │  └─ [legal]/                          # cgv, confidentialite, livraison-retours (CMS)
│  │  ├─ (auth)/                  # connexion, inscription, mot-de-passe-oublie, verification
│  │  ├─ (account)/compte/        # Espace client — layout protégé
│  │  │  ├─ page.tsx  commandes/  paiements/  factures/  vehicules/[id]/historique/
│  │  │  ├─ rendez-vous/  devis/  interventions/  favoris/  adresses/  preferences/  donnees/
│  │  ├─ admin/                   # Back-office — layout protégé (personnel + MFA)
│  │  │  ├─ page.tsx (tableau de bord)
│  │  │  ├─ catalogue/  vehicules/  stock/  achats/  commandes/  clients/  paiements/
│  │  │  ├─ livraisons/  garage/ (prestations, planning, rendez-vous)  devis/  interventions/
│  │  │  ├─ factures/  promotions/  avis/  contenus/  notifications/  personnel/
│  │  │  ├─ parametres/  integrations/  audit/  rapports/
│  │  │  ├─ atelier/              # vues mobile mécanicien
│  │  │  └─ tournees/             # vues mobile livreur
│  │  ├─ api/
│  │  │  ├─ webhooks/pawapay/route.ts       # callbacks dépôts / remboursements
│  │  │  ├─ webhooks/twilio/route.ts        # accusés de réception SMS
│  │  │  ├─ documents/[type]/[id]/route.ts  # PDF générés à la demande (droits vérifiés)
│  │  │  ├─ auth/[...all]/route.ts
│  │  │  └─ health/route.ts
│  │  ├─ layout.tsx  error.tsx  not-found.tsx  sitemap.ts  robots.ts
│  ├─ modules/                    # LOGIQUE MÉTIER (serveur uniquement)
│  │  ├─ catalog/
│  │  │  ├─ index.ts              # API publique du module (seul point d'import autorisé)
│  │  │  ├─ application/          # cas d'usage : createProduct.ts, searchProducts.ts, importProducts.ts…
│  │  │  ├─ domain/               # règles pures, types, erreurs métier
│  │  │  ├─ infra/                # schema.ts (tables Drizzle), repository.ts, queries.ts
│  │  │  ├─ contracts.ts          # schémas Zod d'entrée/sortie
│  │  │  ├─ events.ts             # événements publiés
│  │  │  ├─ permissions.ts        # permissions déclarées par le module
│  │  │  └─ __tests__/
│  │  ├─ identity/  customers/  vehicle-catalog/  pricing/  inventory/  purchasing/
│  │  ├─ sales/  payments/  fulfillment/  garage/  workshop/  billing/
│  │  ├─ engagement/  notifications/  content/  media/  reporting/
│  ├─ integrations/               # ADAPTATEURS externes (implémentent les ports)
│  │  ├─ pawapay/  (client.ts, signature.ts, mapper.ts, fake.ts [dev/test], __tests__)
│  │  ├─ sms/      (twilio.ts, fake.ts)
│  │  ├─ email/    (smtp.ts, fake.ts)
│  │  └─ storage/  (gcs.ts, local-fake.ts)        # images uniquement
│  ├─ platform/                   # SOCLE technique
│  │  ├─ db/ (client.ts, transaction.ts, schema-index.ts)
│  │  ├─ auth/  rbac/ (requirePermission, policies)  audit/  events/ (outbox)
│  │  ├─ jobs/ (pg-boss, registry)  money/  errors/  logger/  idempotency/
│  │  ├─ config/env.ts            # validation Zod des variables d'environnement
│  │  └─ http/ (rate-limit, csrf, security-headers)
│  ├─ ui/                         # DESIGN SYSTEM (client + serveur, aucune logique métier)
│  │  ├─ tokens.css  components/ (Button, ProductCard, PriceTag, StockBadge, CompatibilityBadge…)
│  │  └─ patterns/ (DataTable admin, FormField, EmptyState, ErrorState, Stepper…)
│  ├─ features/                   # composants UI spécifiques par domaine (formulaires, listes)
│  ├─ worker/
│  │  └─ index.ts                 # point d'entrée du conteneur worker : handlers et tâches planifiées pg-boss
│  └─ proxy.ts                    # routage/redirections uniquement (pas de sécurité ici)
├─ tests/
│  ├─ e2e/                        # Playwright : parcours critiques §25
│  └─ integration/                # Testcontainers : paiement, stock, webhooks
├─ docker/
│  ├─ Dockerfile                  # multi-étapes : build Next.js standalone + worker, image finale node:alpine non-root
│  ├─ proxy/nginx-proxy-manager.conf # bloc « Advanced » du Proxy Host NPM (relais, IP réelle, en-tête secret)
│  └─ backup.sh                   # pg_dump chiffré → bucket GCS de sauvegarde
├─ docker-compose.yml             # dev local : postgres, fake-gcs-server, mailpit
├─ docker-stack.yml               # pile Swarm de production : web, worker, postgres, backup
├─ scripts/stack-deploy.sh        # déploiement à distance (exécuté par GitHub Actions)
├─ .env.example                   # documenté, sans secret (APP_URL, PROXY_SHARED_SECRET, DATABASE_URL, SMTP_*, TWILIO_*, PAWAPAY_*, GCS_*…)
└─ .github/workflows/ci.yml
```

**Conventions UI ↔ métier :**
- **Lecture** : Server Components → `modules/x` (fonctions de requête retournant des DTO, jamais des lignes brutes).
- **Écriture** : Server Actions minces → `modules/x/application/*` (validation Zod, `requirePermission`, transaction, audit, outbox). Format de retour uniforme `Result<T, AppError>` pour gérer chargement, erreur, succès et état vide de façon homogène.
- **API externe** (webhooks, cron, futur mobile) : Route Handlers. Une API REST versionnée `/api/v1` n'est créée **que** si un client externe le nécessite (§20.6).
- URL en français (SEO local). Identifiants techniques en anglais dans le code.

**Retours à l'utilisateur (aux couleurs de la charte) :**
- **Confirmation** : jamais `window.confirm`/`alert` ; `ActionForm confirm="…"` ouvre `ConfirmDialog` (`src/ui/dialog.tsx`), ton « danger » pour les suppressions.
- **Succès** : `success="toast"` sur les formulaires qui restent sur la page ; avant une redirection, `redirectWithToast(cible, message)` (`platform/http/flash.ts`) dépose le message dans un cookie bref que le `Toaster` affiche à l'arrivée.
- **Chargement** : barre orange en haut de l'écran pendant la navigation (`NavigationProgress`), squelettes de page (`loading.tsx` → `src/ui/loading.tsx`), boutons d'envoi désactivés avec libellé d'attente, barre de progression dans `FileDrop` pendant l'envoi de fichiers.

---

## 7. Plan de développement par phases

Chaque lot se termine par : tests (unitaires, intégration, E2E du parcours), revue, mise à jour de `docs/exigences.md`, démo sur l'environnement `staging`. **Un lot n'est pas commencé tant que le précédent n'est pas validé** (§26).

### Phase 0 — Cadrage (en cours)
- [x] Analyse du cahier des charges et relevé des ambiguïtés (ce document).
- [x] Validation des décisions §8 (v0.3 : VPS + Docker Compose). Questions métier restantes listées en tête de document.
- [ ] ADR : stack, hébergement, ORM, auth, file d'attente.
- [x] Direction artistique « Atelier de précision », design system et maquettes (accueil, catalogue, fiche produit, tableau de bord admin, navigation) — **validés le 01/12/2026**. Canevas : https://claude.ai/artifact/238yacBicCmUzyicdCGHGa
- [ ] Maquettes restantes, à produire au fil des lots : panier/checkout, espace client, listes et fiches du back-office, vues mobiles mécanicien et livreur.
- [ ] Ouverture des comptes **sandbox** : PawaPay, Twilio (test Sender ID Gabon), SendGrid ; projet GCP.
- [ ] Matrice des exigences (`docs/exigences.md`) avec identifiants.

### Phase 1 — MVP e-commerce

| Lot | Contenu | Dépend de | Critères §25 couverts |
|---|---|---|---|
| **1.1 Socle** | Dépôt, CI, Docker Compose, env Zod, Drizzle + migrations, logger, erreurs, `Money`, audit, outbox, pg-boss + worker, `site_settings`, en-têtes de sécurité, déploiement staging | — | Secrets non exposés |
| **1.2 Identité & RBAC** | Better Auth (e-mail/téléphone, OTP, reset, MFA personnel), rôles/permissions, `requirePermission`, gestion du personnel, layouts protégés | 1.1 | Chaque rôle ne voit que ses modules |
| **1.3 Médias & design system** | Adaptateur GCS, URL signées, flux d'envoi, miniatures ; design system, layout public, header/footer, accessibilité | 1.1 | Image produit dans GCS |
| **1.4 Catalogue & véhicules** | Catégories, marques, produits/variantes, OEM, compatibilités, référentiel véhicules, import/export CSV/Excel, admin catalogue | 1.2, 1.3 | Création produit |
| **1.5 Recherche & vitrine** | Plein texte + trigrammes, filtres, sélecteur véhicule, liste et fiche produit, accueil, bannières, pages de contenu/légales (CMS), FAQ, contact, « pièce introuvable » | 1.4 | Visiteur recherche et consulte |
| **1.6 Stock** | Emplacements, stock initial, mouvements, ajustements, inventaire, alertes, fournisseurs (fiches) | 1.4 | Mouvements historisés |
| **1.7 Clients, panier & pricing** | Fiche client, adresses, véhicules du client, favoris, panier connecté/invité + fusion, moteur `pricing`, promotions et coupons simples | 1.4, 1.6 | Recalcul serveur |
| **1.8 Commandes & réception** | Checkout, commandes, machine à états, réservation/expiration, zones et frais de livraison, retrait (code), livraisons + vue livreur, suivi invité | 1.7 | Mode de réception, stock réservé |
| **1.9 Paiements PawaPay** | Adaptateur PawaPay (sandbox), configuration active, initiation, callbacks, revérification, polling, idempotence, paiements manuels, remboursements, admin des transactions, rapprochement | 1.8 | Paiement initié serveur, mise à jour unique, échec ≠ payé |
| **1.10 Notifications** | Centre de notifications, modèles, adaptateurs SendGrid/SMTP/Twilio, préférences et consentements, journal des tentatives, réessais | 1.1 (branchement à 1.8–1.9) | Bloc « Notifications » |
| **1.11 Reçus & factures** | Séquences, reçus PDF, factures de vente (activables), avoirs | 1.9 + **B5** | Facture selon règles |
| **1.12 Espace client & back-office** | Tableau de bord client, tableau de bord direction (indicateurs réels), gestion clients, exports | 1.8–1.11 | Client consulte sa commande |
| **1.13 Recette & mise en production** | Tests E2E complets, test de charge léger, revue de sécurité, test de **restauration**, guides d'installation et d'administration, passage PawaPay en production | tout | Bloc « Administration et sécurité » |

#### État de la Phase 1 (décembre 2026)

Lots 1.1 à 1.13 livrés et commités. Écarts et précisions par rapport au plan initial :

- **Deux axes sur la commande** : `status` (cycle logistique) et `payment_status` (non payée, en attente,
  payée, partiellement remboursée, remboursée) évoluent séparément. Une commande peut être prête au retrait
  sans être payée (paiement à la caisse) ; la remise exige alors un encaissement.
- **PawaPay v2** : dépôts et remboursements avec identifiant généré par nous, callback simple déclencheur,
  statut relu par l'API, `AMOUNT_MISMATCH` bloquant, vérifications planifiées et rapprochement quotidien.
  Pilote simulé en développement (fin de numéro 048 / 068 / 128).
- **Module `billing`** : reçus automatiques à chaque paiement (`REC-`), factures activables (`FAC-`, instantané
  vendeur et client, taxe incluse arrondie au franc, demi vers le haut), avoirs (`AV-`). Tables rendues immuables par trigger.
  PDF générés à la demande (`@react-pdf/renderer`), jamais stockés.
- **Module `reporting`** : tableau de bord (encaissements nets = paiements − remboursements), compteurs du menu,
  synthèse financière et exports Excel/CSV bornés à 366 jours.
- **Vente au comptoir** : commande saisie au back-office (`placeBackofficeOrder`), remise immédiate possible
  sans notifications intermédiaires.
- **Tests** : unitaires et intégration (Vitest + PostgreSQL éphémère), parcours navigateur Playwright
  (`tests/e2e`). Revue de sécurité : [securite.md](securite.md).
- **Reste à faire hors code** : test de restauration sur la recette, comptes PawaPay / Twilio / SMTP réels,
  test de charge sur l'environnement cible.

### Phase 2 — Gestion du garage

| Lot | Contenu |
|---|---|
| **2.1 Prestations & planning** | Prestations (admin + pages publiques), horaires, fermetures, ressources, calcul des disponibilités |
| **2.2 Rendez-vous** | Prise de RDV client, traitement garage (confirmer/refuser/proposer), contrainte anti-chevauchement, rappels, annulation |
| **2.3 Devis** | Demandes, devis versionnés, PDF, envoi, acceptation/refus en ligne et au comptoir, conversion |
| **2.4 Interventions** | Fiche, statuts configurables/phases, affectation, tâches, temps, médias, notes, vue mécanicien mobile |
| **2.5 Pièces consommées** | Réservation/consommation/réintégration liées au stock, protections anti double déduction |
| **2.6 Facturation atelier & historique** | Facture d'intervention, paiement (lien PawaPay/comptoir), historique véhicule, indicateurs atelier |
| **2.7 Achats fournisseurs** | Bons de commande, réceptions partielles/totales, coûts, historique |

#### État de la Phase 2 (décembre 2026)

- **2.1 / 2.2** : disponibilités calculées à partir des horaires, fermetures, postes et rendez-vous qui occupent un
  créneau ; réservation sérialisée par verrou consultatif et contrainte d'exclusion `btree_gist` sur
  (poste, plage horaire) pour les rendez-vous confirmés ; rappels planifiés (`appointments.remind`).
- **2.3 Devis** (module `quotes`) : numéros `DEV-`, versions (`quote_revisions`) dont la version envoyée est figée
  par trigger (lignes comprises) avec instantané vendeur et taux de taxe ; décisions en ligne (lien signé dérivé,
  sans stockage de jeton) ou au comptoir/téléphone ; expiration nocturne (`quotes.expire`) ; PDF à la demande par
  version (`/api/documents/devis/<version>`). Demande publique « devis atelier » via le module `requests`.
  Un devis accepté est transformé (`converted`) à l'ouverture de l'intervention.
- **2.4 Interventions** (module `interventions`) : numéros `INT-`. Écart assumé sur A2 : les **phases système**
  servent directement de statuts (libellés client dédiés, transitions contrôlées côté serveur) ; les statuts
  d'affichage configurables restent à faire. Sortie de l'attente d'accord conditionnée au devis accepté (ou dérogation
  motivée), restitution conditionnée à une facture (ou dérogation tracée). Portée mécanicien : uniquement ses
  interventions. Chronomètre unique par mécanicien (index unique partiel). Photos privées (URL signées).
- **2.5 Pièces consommées** (`intervention_parts`) : prévue → réservée → posée (→ rendue), ou annulée. Réservation
  via le module stock (source `intervention_part`), consommation par `consumeReservations` (type `intervention`),
  retour par mouvement idempotent `intervention_part:<id>:return`. Prix figé à l'ajout (offre courante ou ligne du
  devis). Pièces hors catalogue sans effet sur le stock. « Terminé » refusé tant qu'une pièce est en attente.
- **2.6 Facture d'atelier et historique** : facture `service` liée à l'intervention (unique), lignes = devis accepté
  (hors pièces) + pièces posées + lignes saisies, émise par `issueInvoice`. Paiements rattachés à la facture
  (`payments.invoice_id`, clé étrangère posée par la migration 0017 pour éviter un import circulaire ; un seul
  paiement Mobile Money actif par facture) ; solde calculé (paiements réussis − avoirs), jamais recopié. Le flux
  PawaPay existant est réutilisé : à la confirmation, reçu et message au client. Documents accessibles au client par
  son compte ou le lien de suivi signé. Historique du véhicule construit à la lecture (aucune table dédiée).
- **2.7 Achats** (module `purchasing`, §3.7) : fournisseurs (code unique), articles achetés avec dernier coût et
  fournisseur habituel, bons de commande `BC-` (brouillon modifiable → envoyé → reçu en partie / reçu, ou annulé tant
  que rien n'est reçu ; clôture motivée d'un reliquat), bons de réception `BR-` : chaque ligne reçue crée un mouvement
  `purchase_receipt` au coût d'achat (clé d'idempotence `goods_receipt_line:<id>`). Écart assumé : `supplier_contacts`
  réduit à un contact sur la fiche, pas de colonne `stock_movement_id` (le mouvement est retrouvé par sa clé).
  Proposition de réapprovisionnement : articles sous leur seuil, quantité = 2 × seuil − disponible − déjà commandé.
- **Retours clients** (module `sales`, §3.8, migration 0019) : demande (client par compte ou lien signé, ou équipe)
  sur commande terminée, numéros `RET-` ; demandé → accepté / refusé → reçu → remboursé ou clôturé. Quantités
  demandées plafonnées par ligne (déjà retourné + retours ouverts). À la réception, `order_items.qty_returned`
  augmente et seules les quantités `restock` reviennent en stock (`customer_return`, clé `return_line:<id>:restock`).
  Remboursement par le flux existant (`refundOrder`). Écart assumé : `restock` est une **quantité** (et non un
  booléen) et pas de `stock_movement_id` (mouvement retrouvé par sa clé). Délai et conditions de retour (B15) :
  non bloquants dans le code, à afficher dans les CGV.

### Phase 3 — Croissance et fidélisation

#### État de la Phase 3 (décembre 2026)

- **Avis clients** (module `engagement`, §3.14, migration 0020) : avis **produit** uniquement, un par client et par
  produit (`reviews_customer_product_unique`), justifié par une ligne de commande terminée non entièrement
  retournée (`order_item_id`, décision B16) ; modération a priori (`pending` → `approved` / `rejected` motivé,
  audit `review.*`) ; une modification repasse en `pending`. Nom public réduit (prénom + initiale, « Client » si
  anonymisé), calculé à la lecture. `AggregateRating` / `Review` en JSON-LD uniquement à partir d'avis publiés.
  Écart assumé : pas d'avis sur les prestations d'atelier (`service_id`, `intervention_id`) à ce stade.
- **Fidélité** (module `engagement`, migration 0021) : registre `loyalty_transactions` en ajout seul (solde = somme,
  pas de table `loyalty_accounts`), clé d'idempotence unique (`order:<id>:earn`, `refund:<id>:reverse`,
  `coupon:<id>`), verrou consultatif par client pour les débits. Gain dans `complete()` (seul chemin vers
  « terminée »), retrait proportionnel dans `applyRefundToOrder` (plafonné aux points de la commande et au solde).
  Conversion en coupon personnel `FID-` à usage unique créé par `pricing.createPersonalCoupon`. Programme inactif si
  `loyalty.enabled`, `loyalty.spend_per_point` ou `loyalty.point_value` manque (aucune valeur pré-remplie).
- **Paniers abandonnés** : tâche `carts.remind` (toutes les heures, minute 20) ; paniers actifs de clients connus,
  inactifs depuis `marketing.cart_reminder_hours` et depuis moins de 7 jours ; `carts.reminder_sent_at` posé par
  mise à jour conditionnelle (jamais deux relances), remis à zéro par toute activité ; e-mail seulement, consentement
  vérifié avant création puis de nouveau à l'envoi. Paniers invités non relancés (aucun contact connu).
- **Carnet d'entretien et rappels** (module `interventions`, migration 0022) : `maintenance_reminders` (véhicule,
  tâche, échéance `date`, kilométrage facultatif, intervention d'origine ; prévu → rappel envoyé → réalisé, ou
  annulé). Tâche quotidienne `maintenance.remind` (9 h) : échéances dans `marketing.maintenance_reminder_days` jours
  et en retard de 30 jours au plus, réclamées par mise à jour conditionnelle (un seul rappel), canaux filtrés par
  consentement. Pas de rappel au kilométrage seul (le kilométrage courant n'est pas connu entre deux passages).
- **Newsletter** (module `engagement`, migration 0023) : `newsletter_campaigns` (objet, message, audience au
  lancement, envoyés, `cursor`, statut envoi en cours → envoyée). `sendNewsletter` (droit `promotions.manage`,
  audité) programme la tâche `newsletter.send` dans la même transaction ; `deliverNewsletter` parcourt l'audience
  (`customers.emailAudiencePage` : dernier `consent_records` `marketing_email` accordé, adresse livrable, non
  anonymisé) par pages de 200 triées par identifiant, la position étant enregistrée avec chaque page ; clé de
  déduplication `newsletter:<campagne>:<client>`, donc un réessai n'envoie jamais deux fois. E-mail seulement (pas de
  SMS groupé). Les coupons personnels (`customer_id` renseigné) sont exclus de la liste et de l'édition des codes promo.
- **Alertes temps réel du personnel et application installable** (`platform/alerts`, migration 0024) :
  `staff_alerts` (type, titre, lien, permission requise ; UUIDv7 donc ordonnées) et `staff_alert_reads` (dernière
  alerte lue par utilisateur). `raiseAlert(tx, …)` s'appelle dans la transaction métier et fait
  `pg_notify('rsa_staff_alerts', id)` : la diffusion n'a lieu qu'à la validation. Une connexion `LISTEN` unique par
  processus (`alerts/hub.ts`, reconnexion avec attente croissante) alimente le flux **Server-Sent Events**
  `/api/admin/alertes` (événements `init` puis `alert`, filtrés par permission ; battement toutes les 25 s ; flux
  fermé après 30 min pour revérifier la session, le navigateur se reconnecte seul). SSE plutôt que WebSocket :
  sens unique serveur → navigateur, compatible avec les gestionnaires de route Next.js sans serveur personnalisé, et
  reconnexion native ; fonctionne avec plusieurs instances (chacune écoute PostgreSQL). Déploiement : désactiver la
  mise en tampon du proxy (`X-Accel-Buffering: no` envoyé) et prévoir un délai de lecture > 25 s.
  Côté navigateur (`admin/_components/alert-center.tsx`) : carillon Web Audio (débloqué au premier geste), cartes,
  `registration.showNotification` via `public/admin-sw.js` (clic → fenêtre ramenée sur la bonne page), Web Locks
  pour n'alerter qu'une fois quand plusieurs onglets sont ouverts, `navigator.setAppBadge`. Manifeste
  `public/admin.webmanifest` (portée `/admin`, icônes tirées du logo). Sources : commande en ligne, paiement
  Mobile Money abouti, rendez-vous en ligne, demande client, décision de devis en ligne, retour demandé par le
  client, avis déposé. Purge après 90 jours (`system.cleanup`). Pas de Web Push : les alertes supposent
  l'application ouverte (même réduite) ; un envoi push serveur (clés VAPID) serait l'étape suivante si l'équipe veut
  être prévenue navigateur fermé.
- **Intégrations configurables dans le back-office** (`platform/integrations`, migration 0025) : table
  `integration_configs` (fournisseur, valeurs non secrètes en JSON, secrets chiffrés AES-256-GCM avec une clé
  dérivée par HKDF de `APP_SECRET`). `getIntegration(code)` résout la configuration (back-office, sinon variables
  d'environnement de secours, sinon « non configuré » : simulation hors production, désactivé en production) avec
  un cache de 15 s par processus ; les adaptateurs (`integrations/*`) reconstruisent leur client quand la
  configuration change. Seules restent obligatoires en environnement : base, URL publique, secret applicatif
  (et `DATA_DIR`). Stockage : pilote **Serveur** (`DATA_DIR/media`, volume `app-data` en production, inclus dans
  la sauvegarde chiffrée) ou Google Cloud Storage (clé JSON saisie). Toutes les images publiques passent par
  `/api/media/public/<clé>` : fichier du disque s'il existe, sinon redirection 301 vers Google ; un changement de
  stockage ne casse donc aucun lien existant. Module `integrations` : écran, enregistrement audité (sans valeur
  secrète) et tests réels (écriture/suppression, e-mail, SMS, opérateurs PawaPay).
- **Non réalisé à ce stade** : WhatsApp (exige un compte WhatsApp Business et des modèles approuvés par Meta),
  recherche VIN et recherche par photo (exigent une source de données ou un service réel, non choisis), analyses
  avancées et multi-dépôt avec transferts (à cadrer : le stock reste mono-dépôt). Promotions avancées limitées à
  l'existant (promotions par périmètre, codes promo, bons personnels).

Périmètre prévu : avis + modération, programme de fidélité, promotions avancées, relance des paniers abandonnés (avec consentement), WhatsApp (modèles approuvés), carnet d'entretien et rappels, recherche VIN (si source fiable), recherche assistée par photo (si service réel), analyses avancées, multi-dépôt/transferts.

### Stratégie de tests (transverse)
- **Unitaires** : domaine pur — calcul de prix, machines à états, règles de stock, mapping PawaPay.
- **Intégration** (PostgreSQL réel en conteneur) : réservations concurrentes (N requêtes simultanées sur le dernier article), webhook rejoué 10 fois, callback perdu → polling, paiement tardif après expiration, double consommation d'une pièce.
- **E2E Playwright** : les scénarios du §25, sur mobile et desktop.
- **Contrats** : les adaptateurs sont testés contre le **sandbox** réel en CI planifiée (pas à chaque commit).

---

## 8. Synthèse des décisions à valider

Merci de répondre par **OK** ou par votre alternative pour chaque ligne.

| # | Décision | Ma recommandation |
|---|---|---|
| D1 | Hébergement | ✅ **v0.3 : VPS dédié, Docker Compose (Next.js, worker, PostgreSQL) derrière Apache** (v0.4 : Docker Swarm derrière Nginx Proxy Manager), GCS pour les images et les sauvegardes |
| D2 | Région | Pays du VPS à choisir après avis juridique sur le transfert des données |
| D3 | ORM | Drizzle |
| D4 | Authentification | Better Auth, MFA obligatoire pour le personnel |
| D5 | File d'attente | ✅ **v0.3 : pg-boss + conteneur worker permanent** |
| D6 | Recherche | PostgreSQL plein texte + trigrammes |
| D7 | Produit = 1..n variantes portant le SKU | Oui (A1) |
| D8 | Client indépendant du compte utilisateur | Oui (A7) |
| D9 | Statuts d'intervention = libellés configurables sur phases fixes | Oui (A2) |
| D10 | Paiements manuels au comptoir | Oui (A6/B2) |
| D11 | Réservation au paiement, sortie de stock à la confirmation | Oui (B1) |
| D12 | Commande invité, téléphone obligatoire | Oui (B3) |
| D13 | Factures activées par paramètre après validation fiscale ; reçus dès la Phase 1 | Oui (A5/B5) |
| D14 | Référentiel véhicules interne importable | Oui (B6) |
| D15 | Fournisseurs (fiches) en Phase 1, bons de commande en Phase 2 | Oui |
| D16 | Français uniquement, i18n prête | Oui (B19) |

**Prochaine étape proposée, après validation :** rédiger les ADR, la matrice d'exigences et le design system (Phase 0), puis démarrer le **lot 1.1 Socle**.
