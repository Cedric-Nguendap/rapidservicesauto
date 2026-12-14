# Guide de déploiement — VPS dédié

Ce guide décrit l'installation de RAPIDE SERVICES AUTO sur un serveur dédié (VPS) avec Docker Compose,
**derrière le serveur Apache déjà en place** (qui gère le domaine et HTTPS), puis les opérations courantes :
mise à jour, retour arrière, sauvegarde et restauration.

Architecture déployée (voir `docs/01-proposition-architecture.md`, §1.3) :

| Service | Rôle |
|---|---|
| Apache (hôte, hors Docker) | Domaine, certificat HTTPS, relais vers `web` sur 127.0.0.1:3000 (`docker/apache/rsa.conf`) |
| `migrate` | Applique les migrations de la base puis s'arrête, avant chaque démarrage |
| `web` | Application Next.js, publiée uniquement sur 127.0.0.1 (`APP_BIND`:`APP_PORT`) |
| `worker` | Tâches de fond (notifications, expirations, vérifications de paiement) |
| `postgres` | Base de données PostgreSQL 16, jamais exposée sur Internet |
| `backup` | Sauvegarde quotidienne chiffrée vers Google Cloud Storage |

---

## 1. Prérequis

- Un VPS Linux récent (Ubuntu 24.04 LTS ou Debian 12), 4 vCPU, 8 Go de RAM et 80 Go de SSD recommandés
  (minimum viable : 2 vCPU, 4 Go).
- Apache 2.4 déjà installé sur le serveur, avec le certificat HTTPS du domaine (Let's Encrypt / certbot ou autre).
- Un nom de domaine dont l'enregistrement DNS `A` (et `AAAA` si IPv6) pointe vers l'IP du VPS.
- Un projet Google Cloud avec :
  - un bucket **sauvegardes** (privé, avec règle de cycle de vie, voir §6) et un compte de service
    `rsa-backup` (création d'objets uniquement sur ce bucket).
  - Facultatif : buckets public et privé pour les fichiers envoyés, si Google Cloud Storage est activé
    dans **Paramètres › Intégrations** (sinon les fichiers restent sur le serveur, volume `app-data`).
- Un compte **Docker Hub** et un dépôt **privé** (ex. `compte/rapide-services-auto`) : il reçoit l'image de
  l'application (`1.2.0`, `latest`) et celle des sauvegardes (`backup-1.2.0`), voir §3 bis. Deux jetons
  d'accès (Docker Hub › Account settings › Personal access tokens) : « Read & Write » pour publier (poste de
  développement ou CI), **« Read-only »** pour le serveur. À défaut de registre, l'image peut être construite
  sur le serveur à partir du code (`./scripts/deploy.sh --build`).

## 2. Préparer le serveur (une seule fois)

Connecté en `root` la première fois :

```bash
# Mises à jour et outils
apt update && apt upgrade -y
apt install -y ufw fail2ban unattended-upgrades ca-certificates curl

# Mises à jour de sécurité automatiques
dpkg-reconfigure -plow unattended-upgrades

# Utilisateur de déploiement (sans mot de passe, clé SSH uniquement)
adduser --disabled-password --gecos "" deploy
mkdir -p /home/deploy/.ssh && cp ~/.ssh/authorized_keys /home/deploy/.ssh/
chown -R deploy:deploy /home/deploy/.ssh && chmod 700 /home/deploy/.ssh

# SSH : clés uniquement, pas de connexion root
sed -i 's/^#\?PasswordAuthentication.*/PasswordAuthentication no/' /etc/ssh/sshd_config
sed -i 's/^#\?PermitRootLogin.*/PermitRootLogin no/' /etc/ssh/sshd_config
systemctl restart ssh

# Pare-feu : SSH, HTTP, HTTPS uniquement (Apache). Le port 3000 de l'application n'est PAS ouvert :
# il n'écoute que sur 127.0.0.1 et n'est joint que par Apache.
ufw default deny incoming
ufw default allow outgoing
ufw allow 22/tcp
ufw allow 80/tcp
ufw allow 443/tcp
ufw enable

# Docker (dépôt officiel)
curl -fsSL https://get.docker.com | sh
usermod -aG docker deploy
```

> Docker contourne `ufw` pour les ports publiés. Seul `web` publie un port, **sur 127.0.0.1 uniquement**
> (`APP_BIND`) : ne jamais le passer à 0.0.0.0, ni ajouter de `ports:` au service `postgres`.

## 3. Installer l'application

En tant qu'utilisateur `deploy` :

```bash
mkdir -p ~/rsa && cd ~/rsa
# Avec Docker Hub, le code source n'est PAS nécessaire sur le serveur. Seuls ces fichiers le sont,
# copiés depuis le poste de développement :
#   scp docker-compose.prod.yml .env.example deploy@<vps>:rsa/
#   scp -r scripts docker deploy@<vps>:rsa/          (deploy.sh, configuration Apache, sauvegarde)
# Sans registre (construction sur le serveur) : git clone <url-du-dépôt> .

cp .env.example .env
chmod 600 .env
nano .env   # compléter : APP_ENV=production, APP_URL=https://<domaine>, APP_SECRET,
            # APP_IMAGE=docker.io/<compte>/rapide-services-auto:<version>,
            # BACKUP_IMAGE=docker.io/<compte>/rapide-services-auto:backup-<version>,
            # APP_BIND=127.0.0.1, APP_PORT=3000, POSTGRES_* (mot de passe long, lettres et chiffres),
            # GCS_BACKUP_BUCKET. E-mails, SMS, paiement et stockage se règlent ensuite dans le
            # back-office (Paramètres › Intégrations) : rien d'autre n'est obligatoire ici.

# Secrets fichiers
mkdir -p secrets && chmod 700 secrets
# Clés JSON des comptes de service (copiées depuis votre poste avec scp)
#   secrets/gcs-backup.json  → compte rsa-backup
# Phrase de chiffrement des sauvegardes (à conserver aussi dans un coffre-fort hors du serveur !)
openssl rand -base64 48 > secrets/backup-passphrase
chmod 600 secrets/*

# Docker Hub : connexion une seule fois (le « mot de passe » demandé est le jeton en LECTURE SEULE),
# puis déploiement
docker login -u <compte>
./scripts/deploy.sh
# … ou sans registre : construction sur le serveur
./scripts/deploy.sh --build
```

Le jeton reste dans `~/.docker/config.json` de l'utilisateur `deploy` ; il n'est jamais écrit dans `.env`
(ce fichier est transmis aux conteneurs).

Le script vérifie `.env`, lance les migrations, démarre les services puis attend que l'application réponde.
L'application refuse de démarrer si la configuration est invalide ; le message liste les variables en cause :

```bash
docker compose -f docker-compose.prod.yml logs web worker migrate
```

### Brancher Apache

```bash
sudo cp docker/apache/rsa.conf /etc/apache2/sites-available/rsa.conf
sudo nano /etc/apache2/sites-available/rsa.conf   # domaine et chemins du certificat
sudo a2enmod proxy proxy_http headers ssl rewrite
sudo a2ensite rsa && sudo apachectl configtest && sudo systemctl reload apache2
```

Points indispensables de cette configuration (déjà présents dans le fichier fourni) :
- `ProxyPreserveHost On` : les formulaires (actions serveur) vérifient que l'origine correspond au domaine ;
- `RequestHeader set X-Real-IP "expr=%{REMOTE_ADDR}"` : l'IP réelle du client, utilisée pour limiter
  les tentatives de connexion ; sans cette ligne, un attaquant pourrait choisir son IP ;
- `/api/admin/alertes` relayé avec `flushpackets=on` et sans compression : alertes en direct du back-office ;
- `LimitRequestBody` à 30 Mo : photos et fichiers d'import.

Vérifier ensuite : `https://<domaine>/api/health` doit répondre `{"status":"ok", ...}`.
Si `worker` est `down`, consulter `docker compose -f docker-compose.prod.yml logs worker`.

### Premier administrateur

Renseigner `ADMIN_EMAIL`, `ADMIN_NAME` et `ADMIN_PASSWORD` (12 caractères minimum, unique) dans `.env`, puis :

```bash
docker compose -f docker-compose.prod.yml run --rm migrate node dist/create-admin.js
```

Le compte est créé, ou promu super administrateur s'il existe déjà ; un mot de passe existant n'est
jamais modifié. Relancer la commande est sans effet. Une fois connecté (la double authentification
est demandée au personnel si `STAFF_MFA_REQUIRED=true`), **retirer `ADMIN_PASSWORD` du fichier `.env`**.
La suite de la configuration se fait dans le back-office : voir le
[guide d'administration](guide-administration.md).

## 3 bis. Publier une version sur Docker Hub

Une version publiée = deux images dans le même dépôt, construites pour `linux/amd64` (processeur des VPS
courants) depuis un commit précis :

| Étiquette | Contenu |
|---|---|
| `1.2.0` et `latest` | application : `web`, `worker` et migrations (`migrate`) |
| `backup-1.2.0` et `backup-latest` | service de sauvegarde (`pg_dump`, chiffrement, envoi) |

**Par la CI (recommandé).** Dans le dépôt GitHub : secrets `DOCKERHUB_USERNAME` et `DOCKERHUB_TOKEN`
(jeton « Read & Write »), variable `DOCKERHUB_REPOSITORY` (ex. `compte/rapide-services-auto`). Puis :

```bash
git tag v1.2.0 && git push origin v1.2.0
```

Le job « Publication Docker Hub » ne publie que si les tests (lint, types, unitaires, intégration) passent.

**Depuis un poste de développement** (Docker avec buildx) :

```bash
docker login -u <compte>                                     # jeton « Read & Write »
DOCKERHUB_REPOSITORY=compte/rapide-services-auto ./scripts/release.sh 1.2.0
```

Le script refuse de publier des modifications non commitées. Pour un VPS ARM (Ampere, Graviton) :
`PLATFORMS=linux/arm64 ./scripts/release.sh 1.2.0`. Une version `1.2.0-rc.1` ne déplace pas `latest`.

## 4. Mettre à jour

```bash
cd ~/rsa
# Avec Docker Hub : passer à la version publiée (met à jour APP_IMAGE et BACKUP_IMAGE dans .env)
./scripts/deploy.sh --tag 1.2.0
# Sans registre : récupérer le code puis reconstruire
git pull && ./scripts/deploy.sh --build
```

Chaque déploiement réussi est inscrit dans `.deploy-history` (date, version, image).

Les migrations s'exécutent automatiquement avant le redémarrage de web et worker. Apache n'a pas
à être rechargé.

Le worker termine les tâches en cours avant de s'arrêter (délai de grâce de 60 secondes).

## 5. Revenir à la version précédente

```bash
./scripts/deploy.sh --rollback        # dernière version déployée avec succès, différente de l'actuelle
./scripts/deploy.sh --tag 1.1.0       # ou une version précise
```

`--rollback` fonctionne aussi après une mise à jour ratée (une version qui ne démarre pas n'est jamais
inscrite dans l'historique).

Les migrations sont conçues pour être **additives** (ajout de colonnes/tables, jamais de suppression
dans la même version que le code qui cesse de les utiliser) : une version précédente du code reste
compatible avec le schéma plus récent. Une migration destructive fait l'objet d'une procédure
spécifique documentée dans sa note de version.

## 6. Sauvegardes

- Le service `backup` exécute `pg_dump` selon `BACKUP_CRON` (par défaut 2 h 30, heure de `TZ`),
  chiffre le fichier (GPG AES-256) et l'envoie dans `gs://<GCS_BACKUP_BUCKET>/<APP_ENV>/`.
- Durée de conservation : **règle de cycle de vie sur le bucket** (ex. suppression après 35 jours).
  La durée légale de conservation des données commerciales reste à valider (voir architecture §0).
- Lancer une sauvegarde immédiate :

  ```bash
  docker compose -f docker-compose.prod.yml exec backup /usr/local/bin/backup.sh
  ```

- La **phrase de chiffrement** (`secrets/backup-passphrase`) doit être conservée hors du serveur :
  sans elle, les sauvegardes sont illisibles.

## 7. Restaurer une sauvegarde (procédure à tester avant la mise en production)

```bash
cd ~/rsa
# 1. Télécharger la sauvegarde voulue (depuis un poste disposant d'un accès en lecture au bucket)
gcloud storage cp gs://<bucket>/production/rsa-<horodatage>.dump.gpg .

# 2. Déchiffrer
gpg --batch --decrypt --passphrase-file secrets/backup-passphrase \
    --output restore.dump rsa-<horodatage>.dump.gpg

# 3. Arrêter l'application (la base reste active)
docker compose -f docker-compose.prod.yml stop web worker

# 4. Restaurer dans la base (remplace les objets existants)
set -a; . ./.env; set +a   # charge POSTGRES_USER et POSTGRES_DB dans le shell
docker compose -f docker-compose.prod.yml exec -T postgres \
  pg_restore --clean --if-exists --no-owner -U "$POSTGRES_USER" -d "$POSTGRES_DB" < restore.dump

# 5. Redémarrer et vérifier /api/health
docker compose -f docker-compose.prod.yml up -d
rm restore.dump rsa-<horodatage>.dump.gpg
```

Le critère d'acceptation §25 impose que cette procédure soit **réellement exécutée** sur l'environnement
de staging avant la première mise en production, et que le résultat soit consigné.

## 8. Environnement de staging

Même procédure dans un dossier séparé (ex. `~/rsa-staging`) avec :
- `APP_ENV=staging`, un sous-domaine dédié (`APP_URL=https://staging.exemple.ga`) ;
- PawaPay **sandbox**, buckets et base **distincts** ;
- sur le même VPS : un autre port local (`APP_PORT=3001`) et un second hôte virtuel Apache copié de
  `docker/apache/rsa.conf` (ServerName du sous-domaine, ProxyPass vers 127.0.0.1:3001).

## 9. Déploiement continu (CD) : chaque envoi déploie

Fonctionnement (`.github/workflows/ci.yml`) :

| Événement | Étapes |
|---|---|
| Demande de fusion | lint, types, tests unitaires et d'intégration, construction de l'image (sans publication) |
| `git push` sur `main` | tests → images `sha-<commit>` sur Docker Hub → déploiement sur le VPS → vérification publique |
| Étiquette `v1.2.0` | tests → images `1.2.0` et `latest` → déploiement → vérification publique |
| Bouton « Run workflow » (Actions) | relance publication et déploiement de `main` |

Rien n'est publié ni déployé si un test échoue. Deux envois rapprochés se déploient l'un après l'autre,
jamais en parallèle ni interrompus. Si la nouvelle version ne démarre pas, le serveur revient seul à la
précédente et le job échoue (alerte GitHub par e-mail).

### 9.1 Sur le serveur (une seule fois, utilisateur `deploy`)

Prérequis : §2 et §3 faits, `./scripts/deploy.sh` a déjà fonctionné une fois à la main, Apache branché.

```bash
# 1. Clé SSH dédiée à la CI (sur votre poste, PAS sur le serveur) — sans phrase de passe
ssh-keygen -t ed25519 -N "" -C github-actions-rsa -f rsa-ci
#    → rsa-ci (privée, pour GitHub) et rsa-ci.pub (publique, pour le serveur)

# 2. Sur le serveur : autoriser cette clé UNIQUEMENT à lancer le script de déploiement
cd ~/rsa && chmod +x scripts/ci-deploy.sh scripts/deploy.sh
echo "command=\"$HOME/rsa/scripts/ci-deploy.sh\",no-port-forwarding,no-X11-forwarding,no-agent-forwarding,no-pty $(cat rsa-ci.pub)" >> ~/.ssh/authorized_keys
chmod 600 ~/.ssh/authorized_keys        # (copier rsa-ci.pub sur le serveur avant, puis le supprimer)

# 3. Docker Hub en lecture seule (si ce n'est pas déjà fait au §3)
docker login -u <compte>

# 4. Outils utilisés par les scripts (présents par défaut sur Ubuntu/Debian)
command -v flock tar curl

# 5. Empreinte du serveur, à copier dans le secret SSH_KNOWN_HOSTS (depuis votre poste)
ssh-keyscan -p 22 <ip-ou-domaine-du-vps>
#    Vérifier qu'elle correspond à celle du serveur : ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub
```

La clé de la CI ne peut ni ouvrir de terminal, ni lancer d'autre commande que `deploy <version>`, ni lire
`.env` ou `secrets/`. Le fichier `.env` reste géré **à la main sur le serveur** : une nouvelle variable
obligatoire doit y être ajoutée avant l'envoi du code qui l'exige (sinon le déploiement échoue et revient
à la version précédente). Pour désactiver le retour arrière automatique : `CI_AUTO_ROLLBACK=false` dans `.env`.

### 9.2 Dans GitHub (Settings du dépôt)

**Secrets and variables › Actions › Repository** :

| Type | Nom | Valeur |
|---|---|---|
| Secret | `DOCKERHUB_USERNAME` | compte Docker Hub |
| Secret | `DOCKERHUB_TOKEN` | jeton Docker Hub « Read & Write » |
| Variable | `DOCKERHUB_REPOSITORY` | `compte/rapide-services-auto` |

**Environments › New environment « production »** :

| Type | Nom | Valeur |
|---|---|---|
| Secret | `SSH_HOST` | IP ou nom du VPS |
| Secret | `SSH_USER` | `deploy` |
| Secret | `SSH_PRIVATE_KEY` | contenu complet de `rsa-ci` (clé privée) |
| Secret | `SSH_KNOWN_HOSTS` | sortie de `ssh-keyscan` (§9.1, étape 5) |
| Variable | `SSH_PORT` | port SSH, si différent de 22 |
| Variable | `APP_URL` | `https://<domaine>` (vérification finale depuis Internet) |
| Variable | `DEPLOY_ENABLED` | `true` — **en dernier**, une fois tout le reste prêt |

Recommandé dans l'environnement « production » : *Deployment branches and tags* limité à `main` et `v*` ;
facultatif : *Required reviewers* pour valider chaque déploiement d'un clic. Dans *Branches*, protéger
`main` (demande de fusion et CI verte obligatoires) : seul du code testé et relu arrive alors en production.

Tant que `DOCKERHUB_REPOSITORY` est vide, rien n'est publié ; tant que `DEPLOY_ENABLED` n'est pas `true`,
rien n'est déployé : la CI reste verte pendant la mise en place.

### 9.3 Premier essai

1. Pousser un commit sur `main` (ou Actions › CI / CD › Run workflow).
2. Suivre le job « Déploiement production » : `Fichiers de déploiement mis à jour`, `Version sha-… en ligne`.
3. Sur le serveur : `cat ~/rsa/.deploy-history` liste les versions déployées ;
   `./scripts/deploy.sh --rollback` reste disponible à la main.
