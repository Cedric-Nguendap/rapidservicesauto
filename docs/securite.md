# Sécurité — état des contrôles

Revue effectuée au lot 1.13 (décembre 2026). À relire à chaque lot qui ajoute une route publique,
un envoi de fichier ou un prestataire externe.

## Accès

| Sujet | Mesure | Où |
|---|---|---|
| Back-office | Toute page passe par `requireStaff(permission)` ; toute action par `staffAction`, et chaque fonction métier revérifie la permission de l'acteur | `src/app/admin`, `src/platform/rbac` |
| Espace client | `requireActionUser` ; les adresses, véhicules et commandes sont filtrés par client | `src/app/(shop)/compte` |
| Commandes invité | Accès par jeton signé dérivé de `APP_SECRET`, ou par numéro + téléphone (limité en débit) | `sales/application/queries.ts` |
| Documents PDF | Personnel autorisé, client propriétaire ou jeton de commande ; sinon **404** (on ne révèle pas l'existence) ; `Cache-Control: private, no-store` | `src/app/api/documents` |
| Exports | `reports.finance` (+ `invoices.read` pour les factures), 366 jours maximum | `reporting/application/exports.ts` |
| Comptes | Mots de passe hachés (Better Auth), double authentification réglable pour tous les comptes (Paramètres › Sécurité), réinitialisation générale qui ferme toutes les sessions, aucune route `/api/auth` exposée, dernier super administrateur protégé | `modules/identity` |

## Mode hors ligne

- Le service worker ne met en cache que l'application hors ligne, qui ne contient aucune donnée. Les pages du back-office
  ne sont jamais conservées.
- La copie locale est limitée à ce que le rôle permet de voir, et **chiffrée** (AES-256-GCM). La clé de lecture est
  elle-même chiffrée par le code PIN (PBKDF2, 600 000 itérations), qui n'est enregistré nulle part
  (`features/offline/vault.ts`). Attente croissante après 5 codes faux, verrouillage après 15 minutes d'inactivité.
- Chaque saisie reçue repasse par les droits et les règles habituels, une seule fois (`modules/offline`).

**Risque accepté** : sur un appareil volé, un code de 6 chiffres peut être trouvé par force brute avec des outils
spécialisés. N'activer ce mode que sur les appareils de l'entreprise, avec le chiffrement du disque (BitLocker), et
préférer un code plus long.

## Limitation de débit (partagée entre processus, stockée dans PostgreSQL)

Connexion (8 essais / 15 min par identifiant, 30 par IP), réinitialisation de mot de passe, codes de
vérification, commande (20 / h / IP), paiement (15 / h), suivi (10 / h), demandes de pièce et contact
(5 / h), coupons, alertes de retour en stock, désabonnement.
L'IP vient de `X-Real-IP`, **réécrit par le reverse proxy** (`proxy_set_header X-Real-IP $remote_addr`,
`docker/proxy/nginx-proxy-manager.conf`) : un client ne peut pas la falsifier en production. Cette ligne est obligatoire. Comme Docker Swarm
publie le port de l'application en contournant le pare-feu, le proxy ajoute aussi un en-tête secret
(`X-RSA-Proxy`, `PROXY_SHARED_SECRET`) : toute requête directe au port publié (4210) est refusée (`src/proxy.ts`).

## Paiements

Le callback PawaPay ne fait foi de rien : le statut est **relu auprès de l'API** avant toute mise à jour,
et un montant différent de celui demandé bloque le paiement (`AMOUNT_MISMATCH`). Les vérifications planifiées rattrapent un callback perdu.

## Retours WhatsApp

`/api/whatsapp/nufisend` n'accepte que des appels signés (HMAC-SHA256 du corps brut, 5 minutes de tolérance). Le statut des
modèles est relu par l'API. Un retour répété ou tardif est sans effet.

## Contenus

- Le HTML saisi au back-office (descriptions, pages, articles, FAQ) est nettoyé à l'enregistrement
  (`platform/html`, sanitize-html, liste blanche de balises).
- Les données structurées JSON-LD échappent `<`.
- Les exports CSV neutralisent les débuts de formule (`=`, `+`, `-`, `@`) (`platform/spreadsheet`).
- Images : type vérifié, 10 Mo maximum, ré-encodées par sharp.

## En-têtes HTTP

CSP (`default-src 'self'`, `frame-ancestors 'none'`, `object-src 'none'`, `form-action 'self'`),
`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, sans `X-Powered-By`
(`next.config.ts`). HSTS est posé par le reverse proxy (option *HSTS* de Nginx Proxy Manager).

**Risque accepté** : `script-src 'unsafe-inline'`. Les nonces imposeraient un rendu dynamique de toutes
les pages publiques. Compensé par le nettoyage systématique du HTML stocké.

## Secrets et configuration

- Tous les secrets sont des variables d'environnement validées au démarrage (`platform/config/env.ts`) ;
  `.env` n'est jamais versionné ; `.env.example` ne contient que des valeurs de développement.
- Les pilotes simulés (`*_DRIVER=fake`) sont **refusés en production**.
- Les journaux masquent téléphones, e-mails, jetons et mots de passe.
- Le compte administrateur initial (`pnpm admin:create`) ne remplace jamais un mot de passe existant.

## Corrections apportées lors de la revue

- **Worker de production** : `dist/worker.js` plantait au démarrage (sharp intégré au bundle).
  Les modules natifs sont désormais externes (`tsup.config.ts`) ; démarrage vérifié.
- **Taille des envois** : le proxy limitait les requêtes à 5 Mo alors que les photos (10 Mo) passent par
  les Server Actions ; limite portée à 30 Mo (`client_max_body_size` côté proxy), alignée sur `serverActions.bodySizeLimit`.

## Reste à faire avant la mise en production

- Restauration de sauvegarde testée sur l'environnement de recette (SOC-12).
- Comptes PawaPay, Twilio et SMTP réels, et URL de callback déclarée chez PawaPay.
- Test d'intrusion externe recommandé avant ouverture au public.
