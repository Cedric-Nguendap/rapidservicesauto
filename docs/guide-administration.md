# Guide d'administration

Pour l'équipe de RAPIDE SERVICES AUTO qui utilise le back-office (`/admin`).
L'installation technique est décrite dans [deploiement-vps.md](deploiement-vps.md).

## 1. Première mise en service

À faire une fois, connecté en super administrateur, dans **Administration → Paramètres**.
Tant qu'un paramètre obligatoire manque, il est signalé « À renseigner » et la fonction concernée
reste masquée côté client. Aucune valeur n'est inventée par le logiciel.

| Groupe | À renseigner |
|---|---|
| Entreprise et contact | Raison sociale, NIF, RCCM, adresse, horaires, téléphone, e-mail, lien vers la carte, numéro WhatsApp |
| Commande et réception | Commande sans compte, retrait au garage, livraison (puis zones et tarifs dans **Ventes → Livraisons**) |
| Paiement | Moyens proposés : Mobile Money en ligne (PawaPay), caisse du garage, paiement à la livraison |
| Stock | Durée de réservation pendant un paiement en ligne (minutes) et pour un paiement à la caisse ou à la livraison (heures) |
| Facturation | **Appliquer la TVA** et son taux (18 % par défaut), mentions légales, délai de **relance des factures impayées**, puis **Émission de factures** (après validation par le comptable) |
| Notifications | Activer l'envoi des e-mails et des SMS une fois les comptes SMTP et Twilio configurés |

Chaque modification est enregistrée dans le **journal d'audit**.

### Intégrations (services externes)

**Paramètres → Intégrations** : tout se règle ici, sans toucher au serveur. Pour chaque service, choisir le
fournisseur, remplir les champs, **Enregistrer**, puis **Tester la configuration enregistrée**.

| Service | Choix | À préparer |
|---|---|---|
| Stockage des fichiers | **Serveur** (par défaut) ou **Google Cloud Storage** | Deux compartiments (public et privé) et la clé JSON d'un compte de service ayant le rôle « Administrateur des objets Storage » |
| E-mails | Désactivé ou **Serveur SMTP** | Serveur, port, identifiant, mot de passe et expéditeur fournis par Brevo, SendGrid, Mailgun ou l'hébergeur |
| SMS | Désactivé ou **Twilio** | Account SID, Auth Token et expéditeur autorisé |
| WhatsApp | Désactivé ou **NufiSend** | Numéro WhatsApp connecté dans NufiSend et clé d'organisation (`nfs_org_…`) ; voir « WhatsApp » au chapitre 7 |
| Paiement Mobile Money | Désactivé ou **PawaPay** | Jeton d'API ; déclarer l'adresse de rappel affichée dans le tableau de bord PawaPay |

- Les mots de passe, jetons et clés sont **chiffrés** et jamais réaffichés : un champ secret laissé vide garde la
  valeur enregistrée. Le journal d'audit indique quels champs ont changé, jamais leur valeur.
- Passer du stockage **Serveur** à **Google Cloud Storage** ne déplace pas les anciens fichiers : ils restent
  servis depuis le serveur, les nouveaux partent chez Google.
- Une modification est prise en compte en moins de 15 secondes, sans redémarrage.
- Un service « Incomplet » ou « Désactivé » n'envoie rien : les messages concernés apparaissent « ignorés » dans
  **Administration → Notifications**, et le paiement Mobile Money en ligne n'est pas proposé aux clients.

### Sauvegardes

**Paramètres → Sauvegardes** : sauvegarde automatique de tout le système (base de données, photos et
documents), chiffrée, chaque jour à l'heure choisie (**heure du Gabon**). Rien à régler sur le serveur.

1. Saisir l'**heure** (la nuit de préférence), la **conservation sur le serveur** (14 jours par défaut) et une
   **phrase de chiffrement** de 16 caractères minimum. **La noter hors du système** (gestionnaire de mots de
   passe) : sans elle, aucune sauvegarde ne peut être relue.
2. Choisir la destination **Serveur + Google Cloud Storage** (recommandé : une sauvegarde gardée uniquement sur
   le serveur disparaît avec lui), indiquer le compartiment dédié aux sauvegardes et coller la clé du compte de
   service des sauvegardes (rôle « Créateur des objets Storage » sur ce compartiment). Laissée vide, c'est la clé
   du stockage des fichiers qui sert. Préparation Google Cloud : guide de déploiement, §4.1.
3. Cocher **Copier aussi les photos et documents** : la nuit, les nouveaux fichiers des compartiments de stockage
   sont copiés dans le compartiment des sauvegardes (copie incrémentale).
4. Activer **Sauvegarde automatique chaque jour**, **Enregistrer**, puis **Tester la configuration** et
   **Sauvegarder maintenant**. Le résultat apparaît dans l'**Historique** (actualiser la page).

- Désactiver l'interrupteur suspend les sauvegardes automatiques ; « Sauvegarder maintenant » reste possible.
- Un échec déclenche une alerte « Système » pour les administrateurs, un bandeau sur le tableau de bord et un
  nouvel essai 30 minutes plus tard (3 par jour au plus). Le bandeau apparaît aussi si aucune sauvegarde n'a
  réussi depuis 36 heures.
- **Télécharger** : dans l'**Historique**, les boutons **Base** et **Fichiers** d'une sauvegarde réussie
  téléchargent ses copies, telles quelles : chiffrées, donc illisibles sans la phrase de chiffrement. Seules les
  copies encore sur le serveur sont proposées (durée de conservation) ; les plus anciennes restent dans le
  compartiment Google Cloud. Réservé à ceux qui règlent les paramètres ; chaque téléchargement est inscrit au
  journal d'audit. Ranger le fichier en lieu sûr (disque externe, coffre) : c'est une copie de toutes les données.
- Changer la phrase de chiffrement ne touche pas aux sauvegardes déjà faites : garder l'ancienne pour les relire.
- Restaurer : une commande remet tout le système dans l'état d'une sauvegarde (base de données et fichiers du
  serveur), `node dist/restore-backup.js --derniere` sur le serveur ou `pnpm backup:restore` en développement.
  L'ancienne base est gardée sous un autre nom. Procédure : guide de déploiement, §5. Faire un essai de
  restauration sur une base de test au moins une fois.

## 2. Personnel et rôles

**Administration → Personnel et rôles** : inviter un membre de l'équipe et lui attribuer un ou plusieurs rôles.
Rôles fournis : Super administrateur, Administrateur, Responsable commercial, Gestionnaire de stock,
Responsable garage, Mécanicien, Comptable, Livreur. Chacun ne voit que les menus de ses permissions.
Le mécanicien ne voit que ses interventions et leurs rendez-vous, le livreur que ses livraisons. Un droit modifié
s'applique en moins d'une minute sur les écrans déjà ouverts, sans se reconnecter.

- **Double authentification (code OTP)** : **Paramètres → Sécurité** (super administrateur).
  - *Activer* : obligatoire pour tout le personnel, demandée aux clients qui l'ont configurée. Un membre du
    personnel qui ne l'a pas encore configurée est invité à le faire avant d'accéder au back-office.
  - *Désactiver* : plus aucun code n'est demandé, à aucun compte. Les configurations sont conservées.
  - *Réinitialiser* : efface la configuration de tous les comptes et **déconnecte tous les appareils**, clients
    compris. Pour une seule personne (téléphone perdu) : **Personnel → sa fiche → Réinitialiser**.
  - Tant que rien n'a été choisi, la variable `STAFF_MFA_REQUIRED` s'applique.
  - Les codes SMS (vérification du numéro, mot de passe oublié, suivi de commande) ne sont pas concernés.
- Le dernier super administrateur ne peut pas être retiré.
- Un compte désactivé perd immédiatement ses sessions.

### Travailler hors ligne

**Pilotage → Hors ligne.** À faire **une fois par personne et par appareil, avant la coupure**, avec Chrome ou Edge :
choisir un code PIN, puis *Activer sur cet appareil*. La copie des données se met ensuite à jour toute seule toutes les
10 minutes environ, tant que le back-office est ouvert.

| Pendant la coupure | |
|---|---|
| Se connecter | Ouvrir le back-office comme d'habitude : l'écran hors ligne demande le nom et le code PIN |
| Possible | Consulter produits, prix, stock, clients et rendez-vous ; vendre au comptoir (bon provisoire) ; entrées et sorties de stock ; étapes, tâches et notes d'atelier |
| Impossible | Mobile Money, SMS et e-mails, factures, devis, commandes du site, première connexion sur un appareil |

- **Retour de la connexion** : laisser l'écran hors ligne ouvert, l'envoi est automatique. Si l'écran a été fermé, un
  bandeau orange du back-office rappelle les saisies à envoyer et demande le code PIN. Si la session a expiré, il
  faut d'abord se reconnecter.
- **Plusieurs postes** : pendant la coupure, ils ne voient pas les saisies des autres. Si deux postes ont vendu la même
  dernière pièce, la seconde vente arrive dans **Hors ligne → Saisies à vérifier** : corriger le stock réel, puis
  *Réessayer*. Si un prix a changé entre-temps, un responsable des paiements peut *Accepter les prix encaissés*.
- **Date des ventes** : la commande est datée du retour de la connexion ; l'heure réelle et le numéro du bon (`HL-…`)
  figurent dans sa note.
- **Code PIN oublié** : il ne peut pas être retrouvé, et les saisies non envoyées de cet appareil sont perdues.
- La copie ne s'ouvre plus après 7 jours sans contact avec le serveur. Désactiver un compte ou tout déconnecter ne
  bloque donc un appareil hors ligne qu'à son retour en ligne, ou au bout de ces 7 jours.

## 3. Catalogue et stock

- **Catalogue et stock → Produits** : fiche produit, variantes (une variante = un SKU), photos (10 Mo maximum),
  références OEM, compatibilités véhicules. Import et export par fichier Excel ou CSV (**Produits → Importer**).
- **Stock** : entrées, ajustements (motif obligatoire), inventaire. Le seuil d'alerte de chaque variante
  alimente le compteur « Stock » du menu et la carte du tableau de bord.
- Le prix et la disponibilité affichés aux clients viennent toujours de l'offre de la variante.

### Supprimer une donnée

Le bouton **Supprimer** (avec confirmation) existe sur chaque fiche : produit, catégorie, marque de pièces,
marque/modèle/motorisation de véhicule, fournisseur, brouillon de bon de commande, client, prestation, poste
d'atelier, zone de livraison, page ou article, promotion, code promo, question de FAQ, bannière, fermeture.

La règle est la même partout, pour ne jamais casser l'historique comptable et légal :

| Situation | Résultat |
|---|---|
| La donnée n'a jamais servi | effacée pour de bon (avec ce qui n'a pas de valeur d'historique : paniers, alertes, tarifs) |
| Elle figure dans une commande, un mouvement de stock, un achat, un rendez-vous, une facture… | **archivée** (produit) ou **désactivée** (marque, fournisseur, zone, prestation, code promo…) : retirée du site et des listes, conservée dans l'historique |
| Client avec historique | **anonymisé** (droit à l'effacement) : nom, téléphone, e-mail, adresses et plaques effacés ; commandes et factures conservées |

Le message affiché après la suppression indique ce qui s'est passé. Exceptions : une catégorie doit être vide
(déplacez d'abord ses produits) ; un bon de commande envoyé s'annule ou se clôture, il ne s'efface pas ; les rôles
du personnel sont ceux du système (leurs droits s'ajustent, ils ne se suppriment pas) ; un membre du personnel se
**désactive** depuis sa fiche. Chaque suppression est tracée dans le journal d'audit.

## 4. Commandes

**Ventes → Commandes**. Une commande suit deux axes indépendants :

- **Statut** : Confirmée → En préparation → Prête au retrait *ou* Expédiée → Terminée (ou Annulée).
- **Paiement** : Non payée, En attente, Payée, Partiellement remboursée, Remboursée.

Points clés :

- **Retrait** : le client reçoit un code à 6 chiffres quand la commande est prête. La remise exige ce code ;
  si la commande n'est pas payée, choisir le moyen d'encaissement au moment de la remise.
- **Livraison** : affecter un livreur (**Ventes → Livraisons**) ; il voit sa tournée dans **Mes livraisons**,
  part (« Je pars livrer » : le client reçoit son code de remise), encaisse si nécessaire et valide la remise avec
  le code du client. En cas d'échec (client absent…), la commande revient en préparation avec le motif.
- **Bon de livraison** (ou **bon de retrait** au comptoir) : sur la fiche commande, « Imprimer » ou « Télécharger
  (PDF) » ; aussi dans **Livraisons** et **Mes livraisons**. Il liste les articles et quantités (sans prix), l'adresse,
  le livreur et le montant à encaisser, avec des cadres de signature (livreur, client « reçu conforme » et réserves).
  Une fois la commande remise, il indique la date de remise et si le code a été vérifié.
- **Vente au comptoir ou par téléphone** : bouton **Créer → Commande**. Option « remise immédiate » pour une
  vente terminée en une fois (aucun SMS intermédiaire n'est envoyé).
- Une commande non payée à l'échéance de réservation est annulée automatiquement et le stock libéré.
- **Recherche globale** : barre du haut ou `Ctrl K`. Elle cherche partout à la fois : commandes, interventions,
  devis, factures, clients, produits (SKU, référence OEM), achats fournisseurs, retours et paiements.
  - **Un numéro émis par RSA**, saisi en entier (CMD-, INT-, DEV-, FAC-, AV-, REC-, PAY-, RMB-, BC-, BR-, RET-,
    RDV-, DEM-, INV-…), ouvre directement la fiche concernée. Pour un document, c'est la fiche qui le porte : une
    facture, un reçu ou un paiement ouvre sa commande ou son intervention.
  - **Un numéro de bon de commande client** affiche en tête une carte « Bon de commande client » qui regroupe la
    commande, l'intervention et la facture qui le citent. Les résultats correspondants portent le badge « BC client ».
  - Chacun ne voit que ce que son rôle permet d'ouvrir (un mécanicien : seulement ses interventions).

### Retours clients

**Ventes → Retours** (compteur jaune dans le menu : retours à traiter). Un retour concerne une commande **terminée**.

1. **Demande** : le client la fait depuis le suivi de sa commande (« Demander un retour » : articles, quantités,
   motif) pendant le **délai de retour** (Paramètres → Commande ; vide = demandes en ligne fermées), ou l'équipe
   la saisit à tout moment sur la fiche commande (carte « Retours »). Numéro `RET-`.
2. **Décision** : « Accepter le retour » ou « Refuser » (message obligatoire en cas de refus). Le client est prévenu
   par e-mail et SMS à chaque étape.
3. **Réception** : indiquer pour chaque ligne la quantité **remise en stock** (0 pour une pièce défectueuse) ; seules
   ces quantités reviennent en stock (mouvement « Retour client »).
4. **Solde** : « Rembourser » (montant proposé = valeur des articles, plafonné à ce qui a été payé ; Mobile Money
   remboursé par l'opérateur, sinon remboursement à remettre au client) **ou** « Clôturer » sans remboursement en
   décrivant la solution (échange, réparation, avoir).

## 5. Paiements

**Ventes → Paiements** liste tous les encaissements et remboursements.

**Encaisser une commande ou une intervention, en une ou plusieurs fois**

| Où | Comment | Moyens |
| --- | --- | --- |
| Nouvelle commande (comptoir) | « Encaisser maintenant » + **Montant encaissé** : vide = la totalité, moins = acompte (les articles restent au garage jusqu'au solde) | Espèces, carte (TPE), virement, autre |
| Commande, carte **Actions** | Total, payé et **reste** ; **Encaisser** propose le reste, un montant inférieur enregistre un acompte | Espèces, carte, virement, autre |
| Commande ou intervention | **Demander un paiement Mobile Money** : numéro du client, opérateur, montant (reste ou acompte). Le client valide sur son téléphone avec son code secret | Mobile Money (PawaPay) |
| Remise (retrait ou livraison) | Le **reste** est exigé avant de remettre (sauf vente à crédit) | Espèces, carte… / livreur |
| Intervention, carte facture | **Encaisser** (reste ou acompte), puis restitution avec reste à payer si besoin | Espèces, carte, virement, autre |
| Espace client | Le client paie en ligne une commande Mobile Money, le **reste après un acompte**, une facture d'atelier ou de vente à crédit | Mobile Money (PawaPay) |

- **Traçabilité** : la carte **Paiements** de la commande liste chaque paiement (référence, moyen, montant,
  statut, encaissé par, date) avec **son reçu**. Le statut affiché est « Acompte versé » tant qu'il reste à payer.
- **Reçus** : un reçu par paiement. S'il reste un montant dû, c'est un **« Reçu d'acompte »** qui indique le
  montant total, le déjà réglé, le montant reçu et le **reste à payer** : c'est le document à remettre pour un
  paiement partiel. La facture, une fois émise, indique aussi « Déjà réglé à ce jour » et le reste à payer.
- Une demande Mobile Money en attente apparaît dans les paiements avec « Vérifier maintenant » ; pendant ce
  temps, aucun autre encaissement n'est possible sur la commande (pas de double paiement).

- Mobile Money : le paiement n'est validé qu'après confirmation par PawaPay. Un paiement « en attente »
  est revérifié automatiquement ; il n'y a rien à faire.
- **Remboursement** : depuis la commande, montant plafonné à ce qui a été encaissé. Mobile Money : renvoyé
  sur le numéro payeur ; espèces : à remettre en caisse.
- **Rapprochement** : compare chaque jour nos paiements aux statuts PawaPay. Les écarts apparaissent avec
  une action « Traité » accompagnée d'une note expliquant la résolution.

## 6. Reçus, factures et avoirs

- Un **reçu** (`REC-…`) est émis automatiquement à chaque paiement encaissé.
- Les **factures** (`FAC-…`) s'émettent depuis la commande quand l'émission est activée dans les paramètres.
  Elles reprennent la raison sociale, le NIF, le RCCM et les mentions légales du moment, et ne sont plus modifiables.
- Un **avoir** (`AV-…`) corrige une facture, dans la limite du montant restant. Une alerte signale un
  remboursement non couvert par un avoir.
- Les PDF sont disponibles depuis la commande, **Garage → Factures**, et l'espace client.

### TVA

Les prix saisis dans le back-office (articles, prestations, lignes de devis et de facture) sont **hors taxes**.
Le réglage **Paramètres → Facturation → Appliquer la TVA** décide de la suite :

| | TVA désactivée (par défaut) | TVA activée |
|---|---|---|
| Boutique | Prix saisis affichés tels quels | Prix affichés **TTC** (fiches, cartes, filtre de prix, prestations du garage) |
| Panier, commande, comptoir, vente hors ligne | Le client paie le prix saisi | Sous-total HT, ligne **TVA**, total **TTC** à payer |
| Devis et factures | « Total » sans mention de taxe | Colonnes **HT**, puis Total HT, TVA et Total TTC |

- Le taux est **figé** sur chaque document : une commande garde le taux du moment où elle est passée, un devis celui
  de son envoi, une facture celui de sa commande (ou, pour une intervention, celui du jour de la facture).
  Changer le taux ne modifie aucun document existant.
- Les documents émis avant cette version gardent leur présentation d'origine (prix TTC, « dont taxe incluse »).
- Le montant dû (paiement en ligne, encaissement, remboursement d'un retour) est toujours le total TTC.

### Impayés et relances

Une facture d'atelier peut être réglée en plusieurs fois : sur la fiche de l'intervention, **Encaisser** propose le
reste à payer, que l'on peut réduire pour enregistrer un **acompte** (un reçu est émis à chaque paiement).

- **Restituer un véhicule non soldé** : quand il reste un montant à payer, la fiche affiche le panneau
  « Restituer avec un reste à payer ». On peut y encaisser un acompte, et il faut indiquer le **motif ou l'accord**
  avec le client (obligatoire s'il reste un montant) et, si possible, une **échéance**. Sans motif, la restitution
  est refusée.
- **Savoir qui doit quoi** : la fiche client affiche une pastille « Doit … » et une carte **Dettes** (factures,
  échéances, retards) ; la liste des clients a le filtre **Avec une dette**. Une alerte apparaît à l'ouverture d'une
  intervention d'un client qui doit déjà de l'argent, et au comptoir quand on choisit un client endetté.
- **Garage → Factures** : colonnes **Reste à payer** et **Échéance**, onglets **Impayées** et **En retard**.
- **Tableau de bord** : tuile « Factures impayées » (total dû, nombre en retard).
- **Échéance et relance** : sur la fiche de l'intervention, « Échéance et relance » modifie la date et l'accord, et
  « Relancer le client maintenant » envoie un rappel immédiat (une fois par heure au plus).
- **Relances automatiques** : chaque matin à 9 h, si **Paramètres → Facturation → Relance des factures impayées**
  est renseigné (N jours), le client reçoit un rappel à l'échéance (sans échéance : N jours après la facture), puis
  tous les N jours, **3 fois au plus**, par e-mail, SMS ou WhatsApp selon les canaux actifs. Le message contient le
  lien de paiement Mobile Money. Vide : aucune relance automatique.
- Le client voit aussi ce qu'il doit dans **Mon compte**, avec un bouton **Payer**.

### Clients professionnels et bons de commande

- **Historique du client** : sur la fiche client, la carte **Historique** résume le facturé, le payé, le reste dû,
  le nombre de visites à l'atelier et de commandes, puis liste les **interventions**, **commandes** et **factures**
  avec leur règlement (« Payée », « Reste … », « Non facturée »). Les filtres **Payées / Non payées** isolent ce qui
  reste à encaisser. Chacun ne voit que les listes et montants permis par son rôle.
- **Particulier ou professionnel** : à la création du client, choisir le type. Pour un professionnel, seule la
  **raison sociale** est obligatoire ; la personne à contacter, le NIF et le RCCM sont facultatifs. La liste des
  clients a les onglets **Tous / Particuliers / Professionnels** et une pastille « Pro ».
- **Numéro de bon de commande du client** : quand une entreprise fournit son propre bon de commande, saisir son
  numéro sur la commande (nouvelle commande ou carte Client de la commande) ou sur l'intervention. Il figure sur la
  facture (« Votre bon de commande : … ») et se retrouve depuis la recherche globale (voir section 4). Il n'est
  plus modifiable une fois la facture émise.

### Vente à crédit (paiement différé)

1. **Autoriser le client** : sur sa fiche, carte **Paiement différé** (réservée au rôle qui gère les paiements) :
   cocher l'autorisation, fixer un **plafond** (vide = sans plafond) et un **délai** de paiement (30 jours par
   défaut). La carte affiche l'encours (factures dues et commandes à crédit non facturées) et le disponible.
2. **Vendre** : au comptoir (**Nouvelle commande**) ou en ligne (client connecté), choisir le paiement
   **Sur compte**. La vente est refusée si elle dépasse le disponible. L'émission de factures doit être activée.
3. **Remettre** : la commande se remet sans encaisser. La **facture est émise automatiquement** à la remise, avec
   l'échéance calculée (aujourd'hui + délai du client).
4. **Encaisser** : sur la commande, carte **Vente à crédit** : montant (acompte possible) et moyen. Le client peut
   aussi payer par Mobile Money depuis le suivi de sa commande ou le lien des relances.
5. **Relances** : identiques aux factures d'atelier (« Échéance et relance », relances automatiques).

Retirer l'autorisation bloque les nouvelles ventes à crédit ; les factures déjà dues restent à encaisser.

## 7. Notifications

**Administration → Notifications** : historique des e-mails, SMS et messages WhatsApp, échecs (icône d'enveloppe dans l'en-tête),
bouton pour relancer un envoi. Les messages marketing ne partent qu'aux clients ayant donné leur accord ;
chaque message contient un lien de désabonnement.

### WhatsApp (NufiSend)

WhatsApp n'accepte que des **modèles approuvés par Meta**. L'application en fournit 26, les soumet elle-même et
n'utilise un modèle qu'une fois approuvé ; en attendant, le SMS part comme d'habitude.

**Mise en place**

1. Dans NufiSend : connecter le numéro WhatsApp, puis créer une **clé d'organisation**.
2. **Paramètres → Intégrations → WhatsApp** : choisir NufiSend, coller la clé, enregistrer, tester (aucun message
   n'est envoyé).
3. **Administration → Notifications → WhatsApp → Synchroniser les modèles** : les modèles absents de NufiSend sont
   soumis à Meta (quelques minutes à 24 heures). L'adresse de retour est déclarée automatiquement : statuts des
   modèles, livraison et lecture des messages arrivent seuls.
4. Activer **Envoyer les messages par WhatsApp**.

**Au quotidien**

- *Avec ou sans document* : reçus (Mobile Money), devis et factures ont deux modèles. Quand le document existe, il
  est joint en PDF avec le modèle « Avec document » ; sinon, ou si ce modèle n'est pas approuvé, le modèle simple
  est utilisé avec un lien.
- *Modifier un texte* : ouvrir le message, changer le texte, **Modifier et soumettre à Meta**. Le modèle n'est pas
  utilisable pendant l'examen.
- *Modèle créé dans NufiSend* : synchroniser, ouvrir le message voulu, le choisir dans **Modèle utilisé** et
  indiquer la donnée à placer dans chaque variable. Si le modèle a un bouton avec lien variable, son adresse doit
  être `https://rapideservicesauto.com/{{1}}`.
- *SMS* : il ne part que si WhatsApp échoue (numéro sans WhatsApp, client désinscrit, panne). **Envoyer aussi le
  SMS** envoie les deux.
- Restent par SMS : les codes de vérification. Restent par e-mail : alertes de l'équipe, newsletter, paniers.
- Les rappels d'entretien demandent l'accord du client pour WhatsApp (espace client → Communications).
- Si l'adresse du site change, les boutons des modèles approuvés gardent l'ancienne : les modèles sont à refaire.

### Alertes en direct et application sur le bureau

Le back-office prévient l'équipe **dès qu'un client agit sur le site**, sans recharger la page : un **son**, une
**carte** en haut à droite de l'écran et, si la fenêtre est réduite ou cachée, une **notification Windows** (comme
WhatsApp Web). Chacun ne reçoit que ce qui concerne son rôle ou une tâche qui lui est confiée ; les administrateurs
(droit « Recevoir toutes les alertes ») reçoivent tout :

| Alerte | Qui la reçoit |
|---|---|
| Nouvelle commande en ligne | Ceux qui traitent les commandes |
| Paiement Mobile Money reçu | Accès aux paiements |
| Rendez-vous demandé en ligne | Gestion des rendez-vous |
| Demande client | Pièce ou question produit : les ventes ; devis d'atelier : le garage ; contact : les deux |
| Demande confiée à quelqu'un | Cette personne |
| Devis accepté ou refusé en ligne | Ceux qui établissent les devis |
| Retour demandé par un client | Ceux qui traitent les commandes |
| Intervention affectée, retirée ou changeant d'étape | Les mécaniciens affectés à cette intervention |
| Travaux finis ou pièces attendues | Le responsable du garage |
| Livraison affectée, retirée ou annulée | Le livreur concerné |
| Livraison impossible | Ceux qui gèrent les livraisons |
| Stock bas ou rupture | Le gestionnaire de stock |
| Avis client à modérer | Modération des avis |

**Mise en place sur un ordinateur (une seule fois)**, avec Google Chrome ou Microsoft Edge :

1. Se connecter au back-office. En bas à droite, cliquer **Activer les alertes**, puis **Autoriser** dans la
   fenêtre du navigateur. Un carillon confirme que le son fonctionne.
2. **Installer l'application** : cliquer sur la cloche, puis **Installer l'application sur cet ordinateur** (ou
   l'icône d'installation à droite de la barre d'adresse). Le back-office s'ouvre alors dans sa propre fenêtre
   « RSA Back-office », avec son icône.
3. **Épingler** : clic droit sur l'icône RSA dans la barre des tâches → **Épingler à la barre des tâches**.
4. Facultatif, ouverture automatique au démarrage du PC : dans Edge, page `edge://apps` ; dans Chrome, page
   `chrome://apps` → clic droit sur RSA ; activer l'option de lancement à l'ouverture de session Windows.

**Au quotidien** : laisser l'application ouverte toute la journée (elle peut être réduite). Le nombre d'alertes non
lues s'affiche sur la cloche, dans le titre de la fenêtre et sur l'icône de la barre des tâches. Ouvrir la cloche
les marque comme lues ; cliquer une alerte ouvre la commande, le rendez-vous ou la demande concernée.

**En cas de problème** :

- *Pas de son* : cliquer une fois n'importe où dans le back-office (le navigateur exige un premier clic après chaque
  ouverture), vérifier « Son activé » dans la cloche et le volume de l'ordinateur. **Tester le son et la
  notification** permet de vérifier.
- *Pas de notification Windows* : cliquer sur le cadenas à gauche de l'adresse → **Notifications : Autoriser** ;
  vérifier que le mode **Ne pas déranger** (ou « Assistant de concentration ») de Windows est désactivé.
- *Point gris sur la cloche* : connexion interrompue ; la reconnexion est automatique et les alertes manquées
  s'affichent au retour.

### Avis clients

**Administration → Avis clients** (permission « Publier les contenus et modérer les avis » ; compteur jaune :
avis à modérer).

- Seul un client **connecté** ayant **reçu** l'article (commande terminée, article non entièrement retourné) peut
  donner son avis, depuis l'onglet « Avis » de la fiche produit. Un avis par client et par produit.
- Rien n'est publié sans relecture : **Publier**, ou **Refuser** avec un motif (affiché au client sur la fiche
  produit, qui peut corriger son avis). Toute modification par le client renvoie l'avis en modération.
- Le public ne voit que le prénom et l'initiale du nom, avec la mention « Achat vérifié ». La note moyenne
  s'affiche sous le titre du produit et dans les données lues par les moteurs de recherche.
- Désactivation complète : **Paramètres → Fidélité et avis → Avis clients**.

### Relance des paniers abandonnés

**Paramètres → Fidélité et avis → Relance de panier abandonné après (heures)** (vide = aucune relance). Toutes
les heures, les clients connus dont le panier est inactif depuis ce délai (et depuis moins de 7 jours) reçoivent
**un seul** e-mail, uniquement s'ils ont accepté les e-mails commerciaux ; le message contient un lien de
désabonnement. Une nouvelle activité sur le panier permet une nouvelle relance plus tard. Les envois
apparaissent dans **Administration → Notifications** (modèle modifiable ou désactivable).

### Rappels d'entretien

- **Planifier** : sur une intervention (carte « Prochain entretien », dès la réparation) ou dans le carnet du
  véhicule (fiche client → Historique) : entretien à prévoir, échéance, kilométrage facultatif.
- **Rappel** : **Paramètres → Fidélité et avis → Rappel d'entretien (jours avant l'échéance)** (vide = aucun rappel).
  Chaque matin, les échéances proches déclenchent **un** rappel par e-mail et/ou SMS, uniquement sur les canaux
  acceptés par le client. Une échéance dépassée de plus de 30 jours n'est plus rappelée.
- **Suivi** : « Réalisé » ou « Annuler » dans le carnet. Le client voit ses entretiens à prévoir dans
  **Mon compte → Mes véhicules → Carnet d'entretien**.

### Newsletter

**Promotions → Newsletter** (droit « Gérer promotions, coupons et fidélité ») : objet et message en texte simple,
puis **Envoyer la newsletter**. Elle part en arrière-plan, par e-mail seulement, aux clients dont le **dernier choix**
accepte les e-mails commerciaux (adresse valide, compte non anonymisé) ; un lien de désabonnement est ajouté à
chaque message. Le nombre de destinataires est affiché avant l'envoi ; le tableau suit l'avancement
(« Envoyés x / y », « En cours » puis « Envoyée »). Un client désabonné pendant l'envoi ne la reçoit pas.

Les bons personnels de fidélité (`FID-…`) n'apparaissent pas dans **Codes promo** : ils se consultent sur la fiche
du client.

### Programme de fidélité

Inactif tant que **Paramètres → Fidélité et avis** n'est pas complet : activer le programme et renseigner le
montant dépensé pour gagner 1 point et la valeur d'un point. Facultatif : points minimum par conversion, validité
des bons (vide = sans expiration).

- Les points sont crédités à la **remise** de la commande (articles après remise, hors livraison). Un
  remboursement retire les points correspondants, sans jamais rendre le solde négatif.
- Le client convertit ses points dans **Mon compte → Fidélité** : il reçoit un bon personnel `FID-…` à usage
  unique, à saisir dans son panier (non cumulable avec les articles déjà en promotion).
- Fiche client, carte **Fidélité** : solde, derniers mouvements et **Ajuster le solde** (motif obligatoire, visible
  par le client ; tracé dans le journal d'audit).
- Désactiver le programme suspend gains et conversions ; les soldes sont conservés.

## 8. Pilotage

- **Tableau de bord** : encaissements nets de la période, ventes par semaine, ventes par catégorie,
  commandes par statut, paiements en attente, stock bas. Chaque bloc n'apparaît qu'avec la permission correspondante.
- **Rapports et exports** : synthèse financière d'une période, exports Excel ou CSV (commandes, lignes,
  paiements, remboursements, factures), 366 jours maximum par export.
- **Journal d'audit** : qui a fait quoi et quand, avec l'état avant et après. Non modifiable.

## 9. Garage

- **Prestations** (Garage → Prestations) : tarif fixe, « à partir de » ou sur devis ; durée obligatoire pour la
  réservation en ligne ; type de poste requis (pont, banc de diagnostic…).
- **Planning** : horaires d'ouverture (plusieurs plages par jour), fermetures exceptionnelles, postes de travail.
  Les réglages de réservation (pas des créneaux, délai minimal, horizon, annulation en ligne, rappel) sont dans
  **Paramètres → Garage** ; tant que le pas des créneaux est vide, la réservation en ligne est fermée.
- **Rendez-vous** : les demandes en ligne arrivent « À traiter ». Confirmer (sur un poste libre), proposer un autre
  horaire ou refuser avec un motif ; le client est prévenu à chaque étape. Un poste ne peut pas être réservé deux fois
  sur le même créneau (contrôle en base). Rendez-vous pris par téléphone ou au comptoir : **Créer → Rendez-vous**.
- **Devis** : à ouvrir depuis une demande client (« Établir un devis »), un rendez-vous (ses prestations deviennent
  les premières lignes), une fiche client ou **Créer → Devis**. Lignes de main-d'œuvre (quantité décimale, ex. 1,5 h),
  pièces du catalogue ou hors catalogue, frais et remise ; les prix sont hors taxes et la TVA s'ajoute si elle est
  activée dans **Paramètres → Facturation** (taux figé à l'envoi). « Enregistrer et envoyer » fige la version (elle ne peut plus être modifiée, même en
  base) et envoie au client un lien pour accepter ou refuser en ligne. Un accord donné au comptoir ou par téléphone
  s'enregistre sur la fiche du devis. Après un refus ou une expiration, « Créer une nouvelle version » reprend les lignes.
  Les devis envoyés passent « Expiré » chaque nuit après leur date de validité (durée par défaut :
  **Paramètres → Garage → Validité des devis**).

- **Interventions** (Garage → Interventions, ou **Créer → Intervention**) : réception d'un véhicule, directe, depuis
  un rendez-vous (« Réceptionner le véhicule ») ou depuis un devis accepté (« Ouvrir l'intervention » : la main-d'œuvre
  devient la liste des tâches). Étapes : réception, diagnostic, attente d'accord client, attente de pièces, réparation,
  travaux terminés, prêt, restitué (ou annulé, avec motif). Sortir de l'attente d'accord exige un devis accepté, ou un
  motif saisi par le responsable ; restituer exige une facture, ou un motif tracé ; s'il reste un montant à payer, un motif (accord) et une
  échéance facultative (voir « Impayés et relances »). Le client reçoit un lien de suivi
  et un SMS aux étapes « réparation », « attente de pièces » et « prêt ».
- **Mécaniciens** : ils ne voient que leurs véhicules (**Mes interventions**, pensé pour le téléphone), renseignent
  diagnostic, tâches, photos (appareil photo du téléphone), notes et temps passé (chronomètre). Ils ne restituent
  ni n'annulent : ces étapes reviennent au responsable. Les notes internes et le temps passé ne sont jamais montrés au client.
- **Pièces d'une intervention** (carte « Pièces ») : une pièce du catalogue est **réservée** dès l'ajout si le stock
  le permet (sinon « Prévue », à réserver plus tard), puis sort du stock quand elle est marquée **« Posée »** (mouvement
  de stock au numéro de l'intervention). « Retirer » libère la réservation ; « Rendre au stock » réintègre une pièce
  posée puis déposée. Les pièces d'un devis accepté sont reprises à son prix. Une pièce hors catalogue (fournie par le
  client, achetée à l'extérieur) est réservée au responsable et ne touche pas le stock. On ne peut pas déclarer les
  travaux terminés tant qu'une pièce est prévue ou réservée ; annuler l'intervention libère toutes les réservations.
  Le client voit les pièces posées sur son suivi.
- **Facture d'atelier** (carte « Facturation » de l'intervention, droit « factures ») : une fois les travaux terminés,
  la facture reprend la main-d'œuvre, les frais et remises du devis accepté et les pièces posées ; on peut ajouter des
  lignes (main-d'œuvre, frais, remise) avant d'émettre. Une seule facture par intervention ; le client la reçoit avec
  son lien de suivi. Le solde s'encaisse au comptoir (espèces, TPE, virement : reçu immédiat) ou le client paie par
  Mobile Money depuis son suivi. Une intervention facturée se restitue sans motif. Une erreur se corrige par un avoir
  (Ventes → Factures).
- **Historique du véhicule** : fiche client → véhicule → « Historique » (passages, kilométrage, travaux, pièces,
  factures). Le client le retrouve dans **Mon compte → Mes véhicules → Carnet d'entretien**.
- **Fournisseurs et achats** (Catalogue et stock → Fournisseurs et achats) : fiche fournisseur (code court unique,
  contact, conditions, délai). « Nouveau bon de commande » crée un brouillon : ajoutez les articles, quantités et coûts
  (laissé vide, le coût reprend le dernier prix d'achat chez ce fournisseur), puis « Enregistrer et marquer envoyé ».
  À l'arrivée, « Enregistrer la réception » avec les quantités réellement livrées : le stock augmente au coût d'achat,
  le reste demeure attendu. Un bon non livré s'annule (motif) ; un reliquat qui ne viendra pas se clôture (motif).
  L'onglet **À réapprovisionner** liste les articles sous leur seuil d'alerte et prépare le bon de commande chez le
  fournisseur habituel (choisi sur la fiche fournisseur, sinon le dernier qui a livré l'article).
  Sur chaque bon, **Télécharger le PDF** (ou **Aperçu**) produit le document à envoyer au fournisseur : coordonnées
  des deux parties, livraison souhaitée, conditions de paiement, lignes et total. Un brouillon est marqué comme tel.
  Chaque réception produit un **bon de réception** (BR-…, lien dans « Réceptions ») : quantités commandées, reçues et
  encore attendues, valeur entrée en stock, remarque (colis abîmé…) et cadres de signature.
  Procédure complète : fournisseur → bon de commande (brouillon) → envoi au fournisseur (PDF) → réception(s) →
  stock augmenté au coût d'achat → clôture (reliquat abandonné, avec motif) ou annulation (avant toute réception).


## 10. Données de démonstration

`pnpm seed:demo` remplit toutes les rubriques avec des données fictives (marques « Exemple », SKU `DEMO-`,
noms suivis de « (démo) », e-mails en `@exemple.test` qui ne peuvent joindre personne). Il est refusé en production
et peut être relancé sans créer de doublon.

| Rubrique | Contenu de démonstration |
|---|---|
| Catalogue | 8 rayons et sous-catégories, 12 produits (promotions, ruptures, article sur commande), 6 marques de pièces dont une masquée, référentiel Toyota, Hyundai, Nissan, Mitsubishi, Suzuki |
| Clients | 5 clients (particuliers et une société) avec adresse et véhicule |
| Commandes | ventes comptoir terminées, commande à traiter, prête au retrait, retirée, en livraison, livrée et encaissée, annulée |
| Achats | 2 fournisseurs ; bons reçu en partie, envoyé, brouillon |
| Atelier | prestations, horaires, postes, 2 rendez-vous, devis envoyé, devis accepté devenu intervention en réparation, véhicule en diagnostic |
| Personnel | un compte par rôle : commercial, magasinier, chef d’atelier, mécanicien, livreur, comptable (`commercial.demo@exemple.test`, `stock.demo@…`, `garage.demo@…`, `mecanicien.demo@…`, `livreur.demo@…`, `comptable.demo@…` ; mot de passe : variable `SEED_DEMO_PASSWORD`, sinon « Mot de passe oublié ») |
| Marketing | promotion −10 % filtration, codes `DEMO10` et `DEMOLIVRAISON`, bannière, avis publié et avis à modérer |
| Contenus | conseils, page « Livraison et retours », FAQ, 2 zones de livraison |

La livraison et les paiements hors ligne sont activés seulement s'ils n'ont jamais été réglés. Pour repartir
d'une base propre avant la mise en production, utilisez une base neuve : ne lancez jamais ce script sur la base réelle.
Le bandeau « Démonstration · données fictives » de la boutique s'affiche tant que `APP_ENV` n'est pas `production`.
