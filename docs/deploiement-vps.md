# Guide de déploiement — VPS dédié

Ce guide décrit l'installation de RAPIDE SERVICES AUTO sur un serveur dédié (VPS) avec Docker Compose,
puis les opérations courantes : mise à jour, retour arrière, sauvegarde et restauration.

Architecture déployée (voir `docs/01-proposition-architecture.md`, §1.3) :

| Service | Rôle |
|---|---|
| `caddy` | Reverse proxy et HTTPS automatique (seul service exposé, ports 80 et 443) |
| `migrate` | Applique les migrations de la base puis s'arrête, avant chaque démarrage |
| `web` | Application Next.js |
| `worker` | Tâches de fond (notifications, expirations, vérifications de paiement) |
| `postgres` | Base de données PostgreSQL 16, jamais exposée sur Internet |
| `backup` | Sauvegarde quotidienne chiffrée vers Google Cloud Storage |

---

## 1. Prérequis

- Un VPS Linux récent (Ubuntu 24.04 LTS ou Debian 12), 4 vCPU, 8 Go de RAM et 80 Go de SSD recommandés
  (minimum viable : 2 vCPU, 4 Go).
- Un nom de domaine dont l'enregistrement DNS `A` (et `AAAA` si IPv6) pointe vers l'IP du VPS.
- Un projet Google Cloud avec :
  - un bucket **public** pour les images du catalogue ;
  - un bucket **privé** pour les photos sensibles (véhicules, interventions, preuves de livraison) ;
  - un bucket **sauvegardes** (privé, avec règle de cycle de vie, voir §6) ;
  - deux comptes de service : `rsa-app` (lecture/écriture sur les buckets images) et `rsa-backup`
    (création d'objets uniquement sur le bucket sauvegardes).
- L'image Docker de l'application publiée dans un registre privé (GHCR ou Artifact Registry).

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

# Pare-feu : SSH, HTTP, HTTPS uniquement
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

> Docker contourne `ufw` pour les ports publiés. Seul `caddy` publie des ports dans
> `docker-compose.prod.yml` : ne jamais ajouter de `ports:` au service `postgres`.

## 3. Installer l'application

En tant qu'utilisateur `deploy` :

```bash
mkdir -p ~/rsa && cd ~/rsa
# Récupérer depuis le dépôt : docker-compose.prod.yml, docker/Caddyfile, docker/backup/, .env.example
git clone <url-du-dépôt> . # ou copier uniquement les fichiers ci-dessus

cp .env.example .env
chmod 600 .env
nano .env   # compléter : APP_ENV=production, APP_URL, APP_DOMAIN, ACME_EMAIL, APP_IMAGE,
            # POSTGRES_* (mot de passe long, lettres et chiffres), drivers réels (gcs, smtp, twilio, pawapay),
            # GCS_*, SMTP_*, TWILIO_*, PAWAPAY_*, GCS_BACKUP_BUCKET

# Secrets fichiers
mkdir -p secrets && chmod 700 secrets
# Clés JSON des comptes de service (copiées depuis votre poste avec scp)
#   secrets/gcs-app.json     → compte rsa-app
#   secrets/gcs-backup.json  → compte rsa-backup
# Phrase de chiffrement des sauvegardes (à conserver aussi dans un coffre-fort hors du serveur !)
openssl rand -base64 48 > secrets/backup-passphrase
chmod 600 secrets/*

# Connexion au registre d'images (jeton en lecture seule)
docker login ghcr.io

# Premier démarrage
docker compose -f docker-compose.prod.yml --env-file .env up -d
docker compose -f docker-compose.prod.yml ps
```

L'application refuse de démarrer si la configuration est invalide, notamment si un adaptateur
`fake` est configuré avec `APP_ENV=production`. Le message d'erreur liste les variables en cause :

```bash
docker compose -f docker-compose.prod.yml logs web worker migrate
```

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

## 4. Mettre à jour

```bash
cd ~/rsa
# 1. Indiquer la nouvelle version dans .env : APP_IMAGE=...:<nouvelle-version>
# 2. Télécharger puis redémarrer (migrate s'exécute automatiquement avant web et worker)
docker compose -f docker-compose.prod.yml --env-file .env pull
docker compose -f docker-compose.prod.yml --env-file .env up -d
docker image prune -f
```

Le worker termine les tâches en cours avant de s'arrêter (délai de grâce de 60 secondes).

## 5. Revenir à la version précédente

```bash
# Remettre l'ancien tag dans APP_IMAGE, puis :
docker compose -f docker-compose.prod.yml --env-file .env up -d
```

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
- `APP_ENV=staging`, un sous-domaine dédié (`APP_DOMAIN=staging.exemple.ga`) ;
- PawaPay **sandbox**, buckets et base **distincts** ;
- des ports différents ne sont pas nécessaires si staging tourne sur un autre VPS. Sur le même VPS,
  un seul Caddy doit servir les deux domaines : demander l'adaptation du Caddyfile.
