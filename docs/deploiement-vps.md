# Guide de déploiement — VPS Linux (Docker Swarm + Nginx Proxy Manager)

**Principe : on ne lance rien sur le serveur.** Chaque `git push` sur `main` fait tout depuis GitHub :
tests → images sur Docker Hub → déploiement sur le Docker Swarm du VPS (piloté par SSH) → vérification
depuis Internet. Nginx Proxy Manager (NPM) garde la main sur le domaine et le certificat HTTPS.

```
Navigateur ──HTTPS──▶ Nginx Proxy Manager ──http://<serveur>:4210──▶ Swarm : web ─┬─ postgres (réseau interne)
                                                                       worker ──────┘
GitHub Actions ──SSH (docker)──▶ docker stack deploy        Docker Hub ──▶ images
```

| Service Swarm | Rôle |
|---|---|
| `rsa_web` | Application ; applique les migrations à chaque démarrage, puis sert le site sur le port 4210 de l'hôte |
| `rsa_worker` | Tâches de fond (notifications, expirations, vérifications de paiement) et sauvegarde quotidienne chiffrée |
| `rsa_postgres` | Base PostgreSQL 16, jamais exposée |

Mises à jour **sans coupure** : la nouvelle version démarre avant l'arrêt de l'ancienne ; si elle n'est pas
en bonne santé, **Swarm revient seul à la précédente** et GitHub signale l'échec.

---

## 1. Ce qu'il faut (une seule fois, ~30 minutes)

### 1.1 Accès SSH de GitHub au serveur (root)

GitHub se connecte en **root** avec une clé dédiée, limitée à Docker : elle ne peut ni ouvrir de terminal,
ni lancer d'autre commande que `docker system dial-stdio`.

**a. Générer la clé — sur votre poste** (PowerShell, Git Bash, Linux ou macOS) :

```bash
ssh-keygen -t ed25519 -N "" -C github-actions-rsa -f rsa-ci
```

Deux fichiers sont créés : `rsa-ci` (clé **privée**, pour GitHub) et `rsa-ci.pub` (clé **publique**, pour le
serveur). `-N ""` : sans phrase de passe (obligatoire, GitHub ne peut pas la saisir).

**b. Autoriser la clé — sur le serveur, connecté en root** (SSH ou console de l'hébergeur).
Remplacer `<CONTENU DE rsa-ci.pub>` par la ligne complète du fichier (`ssh-ed25519 AAAA… github-actions-rsa`) :

```bash
mkdir -p /root/.ssh && chmod 700 /root/.ssh
echo 'command="docker system dial-stdio",no-pty,no-port-forwarding,no-X11-forwarding,no-agent-forwarding <CONTENU DE rsa-ci.pub>' >> /root/.ssh/authorized_keys
chmod 600 /root/.ssh/authorized_keys
# Connexion root par clé autorisée ? (doit afficher yes, prohibit-password ou without-password)
sshd -T | grep -i '^permitrootlogin'
docker info --format '{{.Swarm.LocalNodeState}} {{.Swarm.ControlAvailable}}'   # doit afficher : active true
```

Si `permitrootlogin` affiche `no` : dans `/etc/ssh/sshd_config`, mettre `PermitRootLogin prohibit-password`
(clé seulement, jamais de mot de passe root par SSH), puis `systemctl reload ssh` (ou `sshd`). Vérifier aussi
qu'aucune ligne `AllowUsers` / `AllowGroups` n'exclut root.

**c. Tester depuis votre poste** (avant de remplir GitHub) :

```bash
ssh -i rsa-ci root@<ip-du-vps> docker info --format '{{.Swarm.LocalNodeState}}'   # → active
ssh-keyscan -p 22 <ip-du-vps> > known_hosts.txt                                      # empreinte pour GitHub
```

Le test doit afficher `active` sans demander de mot de passe ; sinon, revoir l'étape b. Ensuite, dans
GitHub : `SSH_PRIVATE_KEY` = contenu **complet** de `rsa-ci` (lignes `-----BEGIN…` et `-----END…`
comprises), `SSH_KNOWN_HOSTS` = contenu de `known_hosts.txt`. Puis **supprimer `rsa-ci` de votre poste** :
une clé qui pilote Docker en root vaut un accès administrateur au serveur.

Si SSH n'écoute pas sur le port 22, l'indiquer partout (`ssh -p`, `ssh-keyscan -p`, variable `SSH_PORT`).

### 1.2 Dans Nginx Proxy Manager

Le proxy fait plus que relayer : il chiffre (HTTPS), transmet le domaine d'origine (sans quoi les
formulaires échouent) et l'IP réelle du client (limitation des tentatives de connexion), ajoute un en-tête
secret qui prouve que la requête passe par lui, et laisse passer sans tampon les alertes en direct du
back-office. Tout cela est dans [`docker/proxy/nginx-proxy-manager.conf`](../docker/proxy/nginx-proxy-manager.conf).

**Hosts › Proxy Hosts › Add Proxy Host** :

| Onglet | Réglage |
|---|---|
| Details | *Domain Names* : `rapideservicesauto.com` · *Scheme* : `http` · *Forward Hostname/IP* : adresse du serveur (voir ci-dessous) · *Forward Port* : `4210` · cocher *Block Common Exploits* |
| SSL | *Request a new SSL Certificate* · cocher *Force SSL*, *HTTP/2 Support*, *HSTS Enabled* |
| Advanced | coller **tout** le fichier [`docker/proxy/nginx-proxy-manager.conf`](../docker/proxy/nginx-proxy-manager.conf) en remplaçant `ADRESSE_DU_SERVEUR` et `SECRET_DU_PROXY` |

- `ADRESSE_DU_SERVEUR` : si NPM tourne dans Docker sur le même serveur (cas habituel), l'**IP du serveur**
  (privée ou publique) — **pas** `127.0.0.1`, qui désignerait le conteneur NPM lui-même. Si NPM est installé
  directement sur le serveur : `127.0.0.1`.
- `SECRET_DU_PROXY` : exactement la valeur de `PROXY_SHARED_SECRET` (§1.4).

Le bloc *Advanced* doit être collé même si l'onglet *Details* est rempli : c'est lui qui ajoute les en-têtes
(avec nginx, un en-tête déclaré hors du bloc `location` n'y est pas transmis). Sans lui, le site répond
**« Accès direct refusé. »**.

Vérification sur le serveur (doit commencer par `<!DOCTYPE html>`) :
`curl -s -H "X-RSA-Proxy: <PROXY_SHARED_SECRET>" http://127.0.0.1:4210/ | head -c 200`

Le port 4210 ne doit pas être ouvert dans le pare-feu ; même s'il l'était (Docker publie les ports en
contournant le pare-feu), l'application refuse toute requête qui ne porte pas l'en-tête secret du proxy.

### 1.3 Docker Hub

Créer un dépôt **privé** `rapide-services-auto` et un jeton d'accès « Read & Write »
(Account settings › Personal access tokens). Le serveur n'a pas besoin de `docker login` : les droits
sont transmis à chaque déploiement.

### 1.4 Dans GitHub (Settings du dépôt)

**Secrets and variables › Actions** (niveau dépôt) :

| Type | Nom | Valeur |
|---|---|---|
| Secret | `DOCKERHUB_USERNAME` | compte Docker Hub |
| Secret | `DOCKERHUB_TOKEN` | jeton « Read & Write » |
| Variable | `DOCKERHUB_REPOSITORY` | `compte/rapide-services-auto` |

**Environments › New environment `production`** :

| Type | Nom | Valeur |
|---|---|---|
| Secret | `SSH_HOST` | IP ou nom du VPS |
| Secret | `SSH_USER` | facultatif : `root` par défaut |
| Secret | `SSH_PRIVATE_KEY` | contenu complet de `rsa-ci` |
| Secret | `SSH_KNOWN_HOSTS` | contenu de `known_hosts.txt` |
| Secret | `PRODUCTION_ENV` | la configuration de production (modèle ci-dessous) |
| Variable | `SSH_PORT` | seulement si différent de 22 |
| Variable | `DEPLOY_ENABLED` | `true` — **à mettre en dernier** |

Modèle de `PRODUCTION_ENV` (chaque valeur se génère avec la commande indiquée) :

```dotenv
APP_ENV=production
APP_URL=https://rapideservicesauto.com
APP_SECRET=                 # openssl rand -base64 48   (ne plus jamais le changer ensuite)
PROXY_SHARED_SECRET=        # openssl rand -hex 32      (le même que dans NPM)
# Double authentification au départ ; ensuite : back-office, Paramètres > Sécurité
STAFF_MFA_REQUIRED=true
LOG_LEVEL=info
APP_PORT=4210
POSTGRES_USER=rsa
POSTGRES_PASSWORD=          # openssl rand -hex 24
POSTGRES_DB=rsa
TZ=Africa/Libreville
# Premier déploiement uniquement : crée le super administrateur, puis RETIRER ADMIN_PASSWORD.
ADMIN_EMAIL=admin@rapideservicesauto.com
ADMIN_NAME=Administrateur
ADMIN_PASSWORD=             # 12 caractères minimum
```

E-mails, SMS, paiement Mobile Money et stockage des images se configurent ensuite dans le back-office
(Paramètres › Intégrations), et les sauvegardes dans Paramètres › Sauvegardes (§4), pas ici. Les autres variables possibles sont décrites dans `.env.example`.

Recommandé : limiter l'environnement `production` aux branches `main` et étiquettes `v*`
(*Deployment branches and tags*) et protéger `main` (demande de fusion et CI verte obligatoires).

### 1.5 Changer de nom de domaine

Le domaine n'est écrit nulle part dans le code : tout vient de `APP_URL` (liens des e-mails et SMS, connexion,
adresse de rappel PawaPay). Domaine actuel : `rapideservicesauto.com`.

1. **Avant** : chaque poste envoie ses saisies hors ligne (elles restent attachées à l'ancienne adresse).
2. **DNS** : enregistrement `A` du domaine vers l'IP du serveur ; un second pour `www` si on veut l'utiliser.
3. **NPM** : dans le Proxy Host existant, remplacer *Domain Names*, puis demander un nouveau certificat
   (onglet SSL). Pour l'ancien domaine et pour `www` : **Redirection Hosts**, code 301, schéma `https`, vers
   `rapideservicesauto.com`, *Preserve Path* coché (les liens déjà envoyés aux clients continuent de fonctionner).
4. **GitHub** : environnement `production`, secret `PRODUCTION_ENV`, mettre `APP_URL=https://rapideservicesauto.com`
   (un secret ne se relit pas : coller le fichier complet, sans changer `APP_SECRET` ni les mots de passe),
   puis relancer **CI / CD**.
5. **Services externes** : adresses de rappel chez PawaPay (affichées dans Paramètres › Intégrations), domaine
   d'envoi des e-mails chez le fournisseur SMTP (SPF, DKIM).
   WhatsApp : synchroniser (nouvelle adresse de retour) et refaire les modèles dont le bouton ouvre l'ancien site.
6. **Postes** : se reconnecter, réinstaller l'application, réactiver les alertes et le mode hors ligne.

## 2. Premier déploiement

1. Vérifier que tout le §1 est fait, puis mettre `DEPLOY_ENABLED` à `true`.
2. Actions › **CI / CD** › **Run workflow** (ou pousser un commit sur `main`).
3. Le job « Déploiement production » affiche `Version sha-… en ligne` puis la réponse de
   `https://rapideservicesauto.com/api/health`.
4. Se connecter avec `ADMIN_EMAIL` / `ADMIN_PASSWORD`, puis **retirer `ADMIN_PASSWORD`** du secret
   `PRODUCTION_ENV` (le compte existe ; relancer est sans effet sur un mot de passe existant).
5. Suite de la configuration dans le back-office : [guide d'administration](guide-administration.md).

**Données de démonstration (facultatif).** La production démarre vide : catégories, marques et modèles de
véhicules, produits, prestations et zones de livraison sont saisis dans le back-office. Pour partir d'un
exemple (données **fictives**, marquées « démo » / `DEMO-`, à remplacer ou supprimer ensuite), sur le serveur :

```bash
# Référentiel seul : catégories, véhicules, produits et stock, contenus, FAQ, zones, atelier, horaires
docker exec -it $(docker ps -q -f name=rsa_web | head -1) node dist/seed-demo.js --force --referentiel
# Tout, y compris clients, commandes, achats, devis et personnel fictifs (à éviter en production réelle)
docker exec -it $(docker ps -q -f name=rsa_web | head -1) node dist/seed-demo.js --force
```

Relancer ne crée pas de doublon.

## 3. Au quotidien

| Je veux… | Je fais… |
|---|---|
| Mettre en production | `git push` sur `main` (version `sha-<commit>`), ou `git tag v1.2.0 && git push origin v1.2.0` |
| Revenir à une version | Actions › CI / CD › Run workflow › *version* : `sha-1a2b3c4` ou `1.2.0` (liste : Docker Hub › Tags) |
| Changer un réglage de `PRODUCTION_ENV` | modifier le secret, puis Run workflow (sans version) |
| Voir l'état | sur le serveur : `docker stack services rsa` ; journaux : `docker service logs -f rsa_web` |

Rien n'est publié ni déployé si un test échoue. Deux envois rapprochés se déploient l'un après l'autre.
Une nouvelle variable obligatoire doit être ajoutée à `PRODUCTION_ENV` **avant** d'envoyer le code qui
l'exige (sinon la nouvelle version ne démarre pas et Swarm garde l'ancienne).

Les migrations sont **additives** (jamais de suppression de colonne dans la version qui cesse de
l'utiliser) : une version précédente reste compatible avec la base, le retour arrière est donc sûr.

## 4. Sauvegardes

Tout se règle dans le back-office, **Paramètres › Sauvegardes** (aucune variable d'environnement, aucun
secret GitHub) : activation, heure (heure du Gabon), durée de conservation sur le serveur, destination Google
Cloud et phrase de chiffrement. Le worker (`rsa_worker`) exécute la sauvegarde chaque jour à l'heure réglée :

1. copie de la base (`pg_dump`, format custom) et des fichiers enregistrés sur le serveur, **chiffrées**
   (OpenPGP AES-256, `gpg`) avec la phrase de chiffrement ;
2. copies gardées sur le serveur (volume `rsa_app-data`, dossier `backups/`) pendant la durée choisie ;
3. si la destination est Google Cloud : envoi des deux fichiers dans le compartiment des sauvegardes
   (`production/base/…`) et **copie incrémentale** des compartiments de stockage des photos et documents
   (`production/fichiers/public|private/…`) : chaque nuit, seuls les nouveaux fichiers partent.

Historique, « Sauvegarder maintenant » et « Tester la configuration » sont sur la même page. Un échec est
signalé aux administrateurs (alerte « Système ») et sur le tableau de bord, avec un nouvel essai 30 minutes
plus tard (3 par jour au plus). Si le worker était arrêté à l'heure prévue, la sauvegarde est rattrapée à son
redémarrage.

### 4.1 Préparer Google Cloud (une fois)

1. **Compartiment dédié** (Cloud Storage › Créer) : par exemple `rsa-sauvegardes`, région
   `europe-west1`, classe *Standard* ou *Nearline*, accès public **bloqué**, contrôle d'accès uniforme.
2. **Cycle de vie** (onglet *Cycle de vie* du compartiment) : *Supprimer l'objet*, âge 35 jours,
   **avec la condition « Le nom de l'objet commence par » `production/base/`**. Sans cette condition, la règle
   effacerait aussi les copies des photos et documents (`production/fichiers/`), qui ne sont envoyées qu'une fois.
3. Recommandé : *Protection* › suppression réversible (*soft delete*) 30 jours, sur ce compartiment **et**
   sur ceux des photos et documents.
4. **Compte de service** (IAM › Comptes de service › Créer) : `rsa-sauvegardes`, sans rôle au niveau du
   projet. Dans le compartiment des sauvegardes › *Autorisations* › Accorder l'accès : ce compte, rôle
   **« Créateur des objets Storage »** (`roles/storage.objectCreator`). Il écrit, mais ne peut ni lire ni
   effacer : un serveur piraté ne peut pas détruire les sauvegardes. Créer une clé JSON pour ce compte.
5. Pour copier les photos et documents, la clé du **stockage des fichiers** (Paramètres › Intégrations) doit
   pouvoir lire ses deux compartiments : c'est déjà le cas si elle peut y écrire (« Administrateur des objets Storage »).
6. Back-office › Paramètres › Sauvegardes : coller la clé JSON, le nom du compartiment, choisir l'heure, saisir
   la phrase de chiffrement (`openssl rand -base64 32`), activer, **Enregistrer**, puis **Tester la configuration**
   et **Sauvegarder maintenant**.

**Conserver la phrase de chiffrement hors du système** (gestionnaire de mots de passe) : sans elle, les
sauvegardes sont illisibles. Elle est enregistrée chiffrée avec `APP_SECRET` : pour remonter la base sur un
nouveau serveur, il faut aussi le même `APP_SECRET` (sinon, ressaisir les clés dans le back-office).

Copies sur le serveur : `docker run --rm -v rsa_app-data:/d alpine ls -lh /d/backups`

## 5. Restaurer une sauvegarde (à tester avant la mise en production)

Une seule commande remet **tout le système** dans l'état de la sauvegarde : la base de données (vidée
puis remplie par la copie) et les fichiers enregistrés sur le serveur (archive de la même sauvegarde).

Ce qu'elle fait, dans l'ordre :

1. déchiffre et vérifie la copie (`pg_restore --list`) : une phrase fausse ou un fichier abîmé arrête tout
   ici, **rien n'est modifié** ;
2. demande de confirmer en tapant le nom de la base (sauf `--oui`) ;
3. restaure la copie dans une base neuve, à côté de l'actuelle, puis la met au niveau de la version de
   l'application (migrations) : une sauvegarde ancienne se restaure donc aussi ;
4. bascule en quelques secondes : connexions coupées, base actuelle renommée `<base>_avant_<date>` (gardée
   par sécurité), base restaurée renommée à sa place ;
5. remplace le dossier `media/` par celui de l'archive (l'ancien est gardé : `media.avant-restauration-<date>`) ;
6. efface la copie déchiffrée.

Phrase de chiffrement : variable `BACKUP_PASSPHRASE`, sinon celle enregistrée dans Paramètres › Sauvegardes
(lue dans la base actuelle), sinon elle est demandée à l'écran.

### Sur le serveur (production)

```bash
# Sauvegardes présentes sur le serveur (sans argument : liste et aide)
docker exec -it $(docker ps -q -f name=rsa_web | head -1) node dist/restore-backup.js

# 1. Arrêter le worker (aucune tâche ni sauvegarde pendant la bascule)
docker service scale rsa_worker=0
# 2. Restaurer la plus récente (ou indiquer un fichier : /app/data/backups/<fichier>.dump.gpg)
docker exec -it $(docker ps -q -f name=rsa_web | head -1) node dist/restore-backup.js --derniere
# 3. Redémarrer
docker service update --force rsa_web
docker service scale rsa_worker=1
```

Options : `--fichiers <archive>.tar.gpg` (par défaut : celle de la même sauvegarde, si elle existe),
`--sans-fichiers` (base seule), `--supprimer-ancienne` (ne pas garder l'ancienne base), `--oui` (sans
confirmation), `--aide`.

Restaurer un fichier venu d'ailleurs (téléchargé depuis le back-office, ou depuis Google Cloud avec un compte
ayant le droit de lecture : `gcloud storage cp gs://<compartiment>/production/base/<fichier>.dump.gpg .`) :

```bash
docker cp <fichier>.dump.gpg $(docker ps -q -f name=rsa_web | head -1):/app/data/backups/
docker exec -it $(docker ps -q -f name=rsa_web | head -1) node dist/restore-backup.js /app/data/backups/<fichier>.dump.gpg
```

**Serveur neuf** (le précédent est perdu) : déployer la pile avec le **même `APP_SECRET`** (sinon les clés
enregistrées dans le back-office sont à ressaisir), copier la sauvegarde comme ci-dessus, restaurer : la phrase
est demandée puisque la base neuve n'en contient pas.

Une fois tout vérifié, supprimer l'ancienne base :
`docker exec -it $(docker ps -q -f name=rsa_postgres) psql -U <POSTGRES_USER> -d postgres -c 'DROP DATABASE "<base>_avant_<date>";'`
et l'ancien dossier : `docker run --rm -v rsa_app-data:/d alpine rm -rf /d/media.avant-restauration-<date>`.

### Sur un poste de développement

```bash
pnpm backup:restore -- <chemin>/<fichier>.dump.gpg   # base de .env (DATABASE_URL) et dossier DATA_DIR
pnpm backup:restore -- --derniere
```

Utile pour examiner une sauvegarde de production en local (bouton « Base » de l'historique). Outils :
`gpg` (fourni par Git pour Windows) et `pg_restore` 16 ; sans client PostgreSQL installé, `pg_restore` est
lancé dans un conteneur `postgres:16-alpine` (Docker Desktop démarré). L'utilisateur de la base doit pouvoir
créer des bases (c'est le cas de `POSTGRES_USER` des images officielles).

### Photos et documents sur Google Cloud

Ils ne sont pas touchés par la commande (ils sont restés dans leurs compartiments). S'il faut les remettre :
- sur Google Cloud : recopier `gs://<compartiment>/production/fichiers/private/` dans le compartiment privé et
  `…/public/` dans le compartiment public (`gcloud storage rsync -r …`). Une copie suffixée `.vN` est une version
  plus récente d'un fichier remplacé : la renommer sans le suffixe si c'est elle qu'il faut garder.

Le critère d'acceptation §25 impose d'exécuter réellement cette procédure sur un environnement de
staging avant la première mise en production, et d'en consigner le résultat.

## 6. Environnement de staging (facultatif)

La pile accepte un autre nom (`STACK_NAME=rsa-staging`) : bases, volumes et secrets séparés, sur le même
serveur. Il suffit d'ajouter dans `.github/workflows/ci.yml` une copie du job `deploy` liée à un environnement
GitHub `staging` (mêmes secrets avec d'autres valeurs : `APP_URL` du sous-domaine, `APP_PORT=4211`, PawaPay
sandbox) et un second Proxy Host NPM pointant vers le port `4211`.
