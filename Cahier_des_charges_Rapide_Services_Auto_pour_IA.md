
# CAHIER DES CHARGES FONCTIONNEL ET TECHNIQUE
## RAPIDE SERVICES AUTO
### Plateforme e-commerce automobile et gestion intégrée de garage

**Version :** 1.0  
**Devise de référence :** Franc CFA – XAF  
**Marché initial :** Gabon  
**Document destiné à :** une IA de conception et de développement logiciel

---

## 1. Instructions générales à l'IA

Tu agis comme une équipe senior composée d'un architecte logiciel, d'un analyste métier, d'un UX/UI designer, d'un développeur full-stack et d'un ingénieur QA.

Ta mission est de concevoir et réaliser une plateforme web professionnelle pour **RAPIDE SERVICES AUTO**, entreprise qui exerce deux activités complémentaires :
1. la vente en ligne de pièces détachées et accessoires automobiles ;
2. les prestations d'entretien, de diagnostic et de réparation automobile.

Le produit ne doit pas être un simple site vitrine. Il s'agit d'une plateforme e-commerce complète, associée à un outil de gestion opérationnelle du garage.

### Règles impératives de réalisation
- Respecter le présent cahier des charges et ne pas supprimer arbitrairement de fonctionnalités.
- Avant de coder, proposer une architecture, un modèle de données, les principaux parcours et un découpage en lots.
- Signaler clairement toute information métier manquante. Ne pas inventer de tarifs, d'adresses, de coordonnées, de politiques de garantie ou de délais.
- Concevoir une interface responsive, accessible, rapide et cohérente avec l'identité visuelle décrite plus bas.
- Séparer les responsabilités métier dans des modules clairement identifiés.
- Ne jamais considérer un paiement comme réussi sur la seule base d'une redirection navigateur.
- Ne jamais exposer les clés API, secrets, identifiants privés ou jetons dans le frontend.
- Prévoir les états de chargement, erreurs, confirmations, états vides et cas limites.
- Les intégrations externes doivent être encapsulées derrière des services/adaptateurs afin de pouvoir changer de fournisseur.
- Les données de démonstration doivent être explicitement identifiées comme fictives.
- Ne pas développer de microservices sans justification. Commencer par un monolithe modulaire.
- Produire des tests unitaires, d'intégration et des tests des parcours critiques.
- Documenter les variables d'environnement et les procédures de déploiement.

---

## 2. Présentation et objectifs du projet

### 2.1 Présentation
RAPIDE SERVICES AUTO est une entreprise automobile basée au Gabon. Elle souhaite disposer d'une plateforme numérique unique permettant aux particuliers et, potentiellement, aux professionnels de :
- rechercher et acheter des pièces automobiles ;
- payer leurs commandes en ligne via les moyens Mobile Money pris en charge par PawaPay au Gabon ;
- choisir le retrait au garage ou une livraison ;
- découvrir les prestations du garage ;
- demander un devis ;
- prendre rendez-vous ;
- suivre une intervention ;
- consulter leur historique d'achats et d'entretien.

L'entreprise doit, de son côté, pouvoir gérer les produits, les stocks, les commandes, les paiements, les clients, les rendez-vous, les devis, les interventions, les factures, les livraisons, les utilisateurs et les indicateurs d'activité.

### 2.2 Objectifs
- Développer les ventes de pièces détachées.
- Simplifier le parcours d'achat et le paiement.
- Centraliser les opérations commerciales et celles du garage.
- Améliorer le suivi des clients et des véhicules.
- Fiabiliser la gestion des stocks.
- Réduire les échanges manuels et les erreurs de traitement.
- Donner au client de la visibilité sur ses commandes et réparations.
- Fournir à la direction des indicateurs fiables.

### 2.3 Périmètre géographique et monétaire
- Marché initial : Gabon.
- Devise de référence : XAF.
- Les montants doivent être stockés et manipulés sans erreurs d'arrondi. Utiliser des entiers en unité monétaire mineure ou une stratégie décimale documentée, jamais des flottants binaires pour les montants.
- Prévoir une architecture extensible à d'autres pays et devises sans rendre cette extension obligatoire pour le MVP.

---

## 3. Identité de marque et direction UX/UI

### 3.1 Identité
- Nom officiel : **RAPIDE SERVICES AUTO**.
- Slogan : **« Votre véhicule, notre priorité ! »**
- Positionnement : industriel, technique, moderne, professionnel, fiable et accessible.
- Symbole de marque : voiture stylisée associée à un bouclier et à un mouvement/flèche évoquant la rapidité.

### 3.2 Palette de couleurs de référence
- Bleu principal : `#0646B8`
- Orange : `#F47721`
- Jaune : `#FFD21C`
- Blanc : `#FFFFFF`
- Gris clair recommandé pour les fonds secondaires : à définir dans le design system.

Le bleu est la couleur dominante. L'orange sert aux actions importantes et aux accents. Le jaune doit être utilisé avec parcimonie pour les mises en évidence. Le blanc et les gris apportent de la lisibilité.

### 3.3 Typographies proposées
- Titres : Rajdhani (Bold/Semibold).
- Texte courant : Inter (Regular/Medium).
- Prévoir des polices de remplacement et une bonne lisibilité sur mobile.

### 3.4 Principes de design
- Interface aérée, hiérarchie visuelle nette et composants cohérents.
- Éviter la surcharge graphique du flyer d'origine.
- Photos réalistes et de bonne qualité pour les véhicules, prestations et produits.
- Cartes produits claires, prix très lisibles et disponibilité explicite.
- Boutons d'action contrastés.
- Navigation simple entre « Boutique » et « Services du garage ».
- Prévoir les états indisponible, sur commande, en rupture, en promotion et bientôt disponible.
- Ne pas utiliser de faux avis, faux chiffres, fausses coordonnées ou faux témoignages.

---

## 4. Profils utilisateurs et droits

Le système doit proposer une gestion des rôles et permissions (RBAC). Les permissions doivent être contrôlées côté serveur.

### 4.1 Visiteur
- Consulter les pages publiques, produits, catégories et prestations.
- Effectuer des recherches.
- Consulter les informations de livraison et les FAQ.
- Créer un compte.
- Selon la configuration, passer une commande en invité.

### 4.2 Client
- Gérer son profil et ses adresses.
- Gérer plusieurs véhicules.
- Passer et suivre des commandes.
- Consulter ses paiements, reçus et factures.
- Gérer ses favoris.
- Demander un devis.
- Prendre et gérer des rendez-vous.
- Suivre ses interventions.
- Consulter son historique automobile.
- Déposer des avis selon les règles configurées.
- Gérer ses préférences de notification et de consentement.

### 4.3 Super administrateur
- Accès global à la configuration et à tous les modules.
- Gestion des utilisateurs, rôles et permissions.
- Consultation des journaux d'audit.
- Configuration des intégrations et paramètres métier.

### 4.4 Administrateur
- Gestion quotidienne selon les permissions accordées.
- Accès aux tableaux de bord et modules autorisés.

### 4.5 Responsable commercial
- Produits, catégories, promotions, commandes, clients et demandes commerciales.

### 4.6 Gestionnaire de stock
- Stocks, mouvements, inventaires, fournisseurs et approvisionnements.

### 4.7 Responsable garage
- Prestations, calendrier, rendez-vous, devis, interventions et affectation des mécaniciens.

### 4.8 Mécanicien
- Consultation des interventions affectées.
- Ajout de diagnostics, notes, pièces utilisées, temps passé et médias autorisés.
- Mise à jour des étapes de travail selon ses droits.

### 4.9 Comptable
- Consultation des ventes, paiements, remboursements, factures et rapports financiers autorisés.

### 4.10 Livreur
- Consultation des livraisons qui lui sont affectées.
- Mise à jour du statut et ajout d'une preuve de livraison si le processus le prévoit.

---

## 5. Fonctionnalités publiques et pages du site

Prévoir au minimum :
- Accueil.
- Boutique / catalogue.
- Catégories.
- Marques automobiles et marques de pièces.
- Recherche avancée.
- Résultats de recherche.
- Détail produit.
- Recherche par véhicule.
- Panier.
- Validation de commande / checkout.
- Résultat et statut de paiement.
- Suivi de commande.
- Prestations du garage.
- Détail d'une prestation.
- Prise de rendez-vous.
- Demande de devis.
- À propos.
- Contact.
- FAQ.
- Blog / conseils automobiles.
- Conditions générales de vente.
- Politique de confidentialité.
- Politique de livraison, retour et remboursement.
- Connexion, inscription et récupération de compte.
- Espace client.

Les pages légales et les politiques doivent être configurables et validées par l'entreprise avant publication.

---

## 6. Module catalogue et produits

### 6.1 Catégories initiales
Prévoir une taxonomie administrable. Les catégories initiales proposées sont :
- Moteur et accessoires moteur.
- Freinage.
- Embrayage et transmission.
- Suspension et direction.
- Pneumatiques et jantes.
- Batterie et électricité.
- Filtration.
- Climatisation.
- Carrosserie.
- Lubrifiants et huiles.
- Accessoires automobiles.

Les catégories doivent être créées, renommées, réordonnées, activées, désactivées et hiérarchisées.

### 6.2 Gestion des produits
Chaque produit peut comporter :
- Nom et slug.
- Référence interne / SKU.
- Référence constructeur / OEM, si disponible.
- Description courte et détaillée.
- Catégorie et sous-catégorie.
- Marque du fabricant.
- État : neuf, occasion ou reconditionné.
- Prix de vente.
- Prix promotionnel et période de validité.
- Devise.
- Images multiples et image principale.
- Caractéristiques techniques.
- Compatibilités véhicules.
- Garantie, si applicable.
- Disponibilité : en stock, sur commande, indisponible, précommande si activée.
- Quantité en stock et seuil d'alerte.
- Poids et dimensions si nécessaires à la livraison.
- Statut de publication.
- Produits associés et complémentaires.

### 6.3 Fonctions catalogue
- Création, modification, archivage et suppression contrôlée.
- Import CSV/Excel avec aperçu, validation et rapport d'erreurs.
- Export CSV/Excel.
- Gestion des marques.
- Gestion des fournisseurs.
- Gestion des promotions.
- Gestion des produits les plus vendus et nouveautés.
- Gestion des produits mis en avant.
- Gestion des variantes lorsque nécessaire.

### 6.4 Compatibilité véhicule
Modéliser les véhicules et les relations de compatibilité entre pièces et véhicules. Les critères peuvent inclure :
- Marque.
- Modèle.
- Génération / version.
- Année ou plage d'années.
- Motorisation.
- Carburant.
- Cylindrée.
- Puissance ou code moteur lorsque les données sont disponibles.
- Référence OEM.

Ne jamais affirmer qu'une pièce est compatible si la donnée n'est pas validée. Afficher une mention de vérification lorsque la compatibilité est incertaine.

---

## 7. Recherche de pièces et véhicules

Prévoir :
- Recherche textuelle par nom, SKU ou référence OEM.
- Filtres par catégorie, marque, prix, état et disponibilité.
- Recherche par marque, modèle, année et motorisation du véhicule.
- Sélection et mémorisation des véhicules du client.
- Recherche par numéro VIN en phase ultérieure, sous réserve d'une source de données fiable et autorisée.
- Formulaire « Je ne trouve pas ma pièce » avec description, véhicule et ajout de photos.
- Possibilité de transmettre une demande au service commercial.
- Recherche par photo comme évolution ultérieure ; ne pas promettre une identification automatique sans service réellement intégré et testé.

---

## 8. Fiches produits

Chaque fiche produit doit afficher :
- Galerie d'images.
- Nom, marque, référence et état.
- Prix et éventuel prix promotionnel.
- Disponibilité et délai indicatif si connu.
- Description et caractéristiques.
- Compatibilité véhicule.
- Informations de garantie si disponibles.
- Conditions de livraison ou de retrait.
- Quantité sélectionnable.
- Ajouter au panier.
- Commander.
- Ajouter aux favoris.
- Contacter le garage / demander confirmation via le canal configuré.
- Produits associés.

---

## 9. Panier et checkout

### 9.1 Panier
- Ajouter, retirer et modifier la quantité des articles.
- Recalculer les montants côté serveur.
- Afficher les prix, sous-totaux, réductions, frais et total.
- Appliquer un code promotionnel.
- Conserver le panier pour un client connecté.
- Gérer les paniers invités selon la politique choisie.
- Revalider prix et disponibilité au checkout.
- Prévenir les modifications de stock ou de prix avant paiement.

### 9.2 Commande
Le parcours de commande :
1. Vérification du panier.
2. Identification du client ou saisie des coordonnées invité si activé.
3. Choix ou saisie de l'adresse.
4. Choix du retrait ou de la livraison.
5. Calcul des frais.
6. Récapitulatif.
7. Choix du paiement.
8. Confirmation.
9. Suivi de la commande.

### 9.3 Statuts de commande
Prévoir des statuts métier distincts et documentés :
- Brouillon / panier converti si utile.
- En attente de paiement.
- Paiement en cours.
- Payée.
- En préparation.
- Prête au retrait.
- Expédiée / en livraison.
- Livrée / retirée.
- Annulée.
- Remboursement en cours.
- Remboursée partiellement ou totalement.

Les transitions doivent être contrôlées. Une commande payée ne doit pas être modifiée librement sans trace d'audit.

### 9.4 Réservation de stock
- Distinguer stock physique, stock réservé et stock disponible à la vente.
- Définir une durée de réservation configurable au début du paiement.
- Libérer la réservation en cas d'échec ou d'expiration selon une tâche planifiée fiable.
- Déduire le stock selon une règle métier explicite, avec journal de mouvements.
- Éviter les ventes simultanées au-delà du stock disponible.

---

## 10. Paiement Mobile Money via PawaPay

### 10.1 Périmètre
Intégrer PawaPay comme prestataire de paiement pour le marché gabonais. L'application doit afficher uniquement les opérateurs et méthodes effectivement activés et confirmés sur le compte marchand PawaPay de l'entreprise. Ne pas supposer qu'un opérateur est disponible sans vérification contractuelle et technique.

### 10.2 Parcours
- Le client choisit Mobile Money.
- Le frontend collecte uniquement les informations nécessaires.
- Le backend crée une transaction auprès de PawaPay.
- Le client autorise le paiement sur son téléphone selon le parcours opérateur.
- Le backend reçoit le résultat par webhook et/ou interroge le statut auprès de PawaPay.
- Le système met à jour le paiement et la commande après vérification fiable.
- Le client reçoit une confirmation.

### 10.3 Exigences techniques
- Clés et secrets PawaPay exclusivement côté serveur.
- Environnements Sandbox et production séparés.
- Référence de transaction interne unique.
- Référence PawaPay stockée.
- Gestion des délais, statuts en attente, échecs, expirations et succès.
- Webhooks sécurisés et vérifiés selon les mécanismes documentés par PawaPay.
- Idempotence des opérations et des traitements de webhook.
- Protection contre les doubles paiements et doubles mises à jour.
- Rapprochement des paiements.
- Journal d'événements de paiement.
- Gestion des remboursements selon les capacités et autorisations disponibles.
- Ne pas se fier à la redirection frontend comme preuve de paiement.
- Ne jamais stocker les données sensibles de paiement qui ne sont pas nécessaires.

### 10.4 Administration des paiements
- Liste et recherche des transactions.
- Filtres par période, statut, opérateur, client et commande.
- Détail de transaction.
- Références internes et prestataire.
- Historique des événements.
- Rapprochement.
- Export des transactions.
- Gestion des remboursements autorisés.

---

## 11. Livraison et retrait

### 11.1 Modes de réception
- Retrait au garage.
- Livraison à l'adresse du client.

Les deux modes doivent pouvoir être activés ou désactivés par l'administrateur.

### 11.2 Gestion de livraison
- Gestion des zones desservies.
- Gestion des frais par zone, montant, poids ou règle configurable.
- Livraison gratuite à partir d'un seuil si activée.
- Gestion des livreurs.
- Attribution des commandes.
- Statuts : à préparer, prêt, attribué, en cours, livré, échec de livraison, retourné.
- Suivi et historique.
- Preuve de livraison selon le processus retenu.
- Notifications client.

Ne pas afficher un délai ou un prix de livraison inventé. Les règles doivent être configurées par l'entreprise.

---

## 12. Prestations du garage

### 12.1 Catalogue des prestations
Prévoir notamment :
- Réparation toutes marques.
- Vidange moteur.
- Freinage.
- Pneumatiques : vente et montage.
- Diagnostic électronique / scanage.
- Parallélisme.
- Recharge et entretien de climatisation.
- Diagnostic automobile.

Chaque prestation comprend :
- Nom.
- Description.
- Images.
- Tarif fixe ou indicatif si connu.
- Durée estimative si connue.
- Conditions.
- Disponibilités.
- Statut actif/inactif.

### 12.2 Prise de rendez-vous
Le client peut :
- Sélectionner une prestation.
- Sélectionner un véhicule enregistré ou saisir un véhicule.
- Choisir une date et un créneau disponible.
- Décrire le problème.
- Joindre photos ou documents.
- Envoyer une demande.
- Consulter le statut et annuler selon les règles définies.

Le garage peut accepter, refuser ou proposer un autre créneau. Le calendrier doit éviter les doubles réservations et tenir compte des horaires, jours fermés, ressources et capacités configurées.

### 12.3 Demande de devis
- Formulaire avec client, véhicule, description et pièces jointes.
- Qualification par le garage.
- Ajout des opérations, pièces, main-d'œuvre, frais et taxes applicables.
- Date de validité du devis.
- Envoi au client.
- Acceptation ou refus par le client.
- Historique des versions et échanges.
- Conversion d'un devis accepté en intervention ou commande selon le cas.

Ne pas inventer de taux de taxe ou de règle fiscale. Ces paramètres doivent être validés par l'entreprise et son conseil comptable.

---

## 13. Gestion des interventions

Chaque intervention doit disposer d'une fiche comprenant :
- Numéro unique.
- Client.
- Véhicule.
- Rendez-vous et devis associés.
- Date d'entrée au garage.
- Problème signalé.
- Diagnostic.
- Travaux à effectuer.
- Mécanicien(s) affecté(s).
- Pièces nécessaires et pièces consommées.
- Temps passé.
- Main-d'œuvre.
- Coût des pièces.
- Frais supplémentaires.
- Observations.
- Photos avant/après.
- Date estimée et date réelle de sortie.
- Facture associée.

### Statuts suggérés
- Demande reçue.
- Véhicule attendu.
- Véhicule réceptionné.
- Diagnostic en cours.
- Devis transmis.
- En attente de validation client.
- En attente de pièces.
- En réparation.
- Travaux terminés.
- Véhicule prêt.
- Véhicule livré.

Les statuts doivent être configurables et leurs transitions historisées.

### Pièces consommées
- Réserver ou sortir les pièces du stock selon le processus défini.
- Associer chaque pièce à l'intervention.
- Tracer l'utilisateur, la date et la quantité.
- Réintégrer le stock en cas d'annulation ou de retour validé.
- Éviter qu'une même pièce soit déduite deux fois.

---

## 14. Espace client

### 14.1 Compte
- Inscription et connexion.
- Vérification des coordonnées selon les mécanismes retenus.
- Mot de passe oublié.
- Modification du profil.
- Gestion des adresses.
- Gestion des préférences de communication.
- Consentements et désinscription des communications marketing.
- Demande de suppression du compte conformément aux obligations applicables.

Prévoir la commande avec ou sans compte si cette option est activée par l'administrateur.

### 14.2 Tableau de bord
- Résumé des dernières commandes.
- Paiements.
- Rendez-vous à venir.
- Devis à valider.
- Interventions en cours.
- Notifications.
- Factures et reçus.
- Favoris.

### 14.3 Garage personnel / véhicules
Le client peut enregistrer plusieurs véhicules :
- Marque.
- Modèle.
- Version.
- Année.
- Motorisation.
- Carburant.
- Cylindrée.
- Immatriculation.
- VIN facultatif.
- Photo facultative.

### 14.4 Historique automobile
Par véhicule :
- Achats de pièces liés au véhicule si renseignés.
- Réparations.
- Vidanges.
- Diagnostics.
- Interventions.
- Factures.
- Recommandations et rappels d'entretien configurés.

---

## 15. Gestion des stocks et approvisionnements

### 15.1 Stock
- Stock physique.
- Stock réservé.
- Stock disponible.
- Entrées et sorties.
- Transferts si plusieurs dépôts sont activés.
- Ajustements justifiés.
- Inventaires.
- Seuils d'alerte.
- Ruptures.
- Historique complet des mouvements.

### 15.2 Fournisseurs et approvisionnement
- Fiches fournisseurs.
- Contacts.
- Références fournisseurs.
- Bons de commande fournisseur.
- Réception partielle ou totale.
- Mise à jour des quantités et coûts d'achat.
- Historique des approvisionnements.
- Export des données.

### 15.3 Valorisation
Prévoir une base permettant de suivre le coût d'acquisition et les marges. La méthode de valorisation des stocks (FIFO, coût moyen pondéré ou autre) doit être choisie et validée par l'entreprise avant son implémentation comptable.

---

## 16. Facturation et gestion financière

- Devis.
- Factures de vente de pièces.
- Factures de prestations.
- Reçus de paiement.
- Avoirs et remboursements.
- Suivi des paiements partiels si cette règle est autorisée.
- Historique des encaissements.
- Dépenses enregistrées si le périmètre comptable est activé.
- Créances clients.
- Rapports par période.
- Export CSV/Excel/PDF.
- Séparation des revenus pièces et prestations.
- Rapprochement avec PawaPay.

Les numérotations, mentions légales, taxes, obligations de facturation et règles comptables doivent être configurées après validation des exigences applicables au Gabon. Ne pas présenter l'application comme un logiciel fiscalement certifié sans preuve.

---

## 17. Notifications : e-mail, SMS et WhatsApp

Le système doit disposer d'un **centre de notifications configurable**. Les fournisseurs ne doivent pas être codés en dur dans les modules métier.

### 17.1 Canaux
- E-mail.
- SMS.
- WhatsApp Business / API, si le compte et les autorisations nécessaires sont disponibles.

### 17.2 Fournisseurs
- SMS : Twilio comme fournisseur initial envisagé.
- E-mail : fournisseur configurable, par exemple Twilio SendGrid, SMTP ou un autre fournisseur compatible.
- WhatsApp : fournisseur/API à définir et configurer séparément.

Twilio est un exemple de fournisseur, pas une dépendance obligatoire. Prévoir des adaptateurs afin de pouvoir remplacer le fournisseur sans réécrire la logique métier.

### 17.3 Événements de notification
- Création de compte.
- Confirmation de commande.
- Paiement réussi ou échoué.
- Commande en préparation.
- Commande prête au retrait.
- Commande expédiée ou livrée.
- Confirmation ou modification de rendez-vous.
- Rappel de rendez-vous.
- Devis disponible.
- Devis accepté ou refusé.
- Changement de statut d'intervention.
- Véhicule prêt.
- Facture disponible.
- Réinitialisation du mot de passe et alertes de sécurité.

### 17.4 Configuration
- Activer/désactiver chaque canal.
- Choisir le fournisseur actif.
- Configurer les identifiants dans des secrets serveur.
- Configurer les expéditeurs autorisés.
- Gérer les modèles de messages.
- Définir les langues si nécessaire.
- Gérer les préférences et consentements.
- Journaliser les envois, statuts, erreurs et tentatives.
- Prévoir des reprises contrôlées en cas d'échec.
- Éviter l'envoi multiple d'une même notification.
- Séparer les messages transactionnels des communications marketing.
- Respecter les règles de consentement, désinscription et fenêtres de communication propres à chaque canal.

---

## 18. Marketing et fidélisation

- Bannières de la page d'accueil.
- Promotions.
- Codes de réduction.
- Coupons.
- Produits mis en avant.
- Produits favoris.
- Avis et notes clients.
- Modération des avis.
- Programme de fidélité configurable.
- Historique d'achats.
- Relance des paniers abandonnés avec consentement et règles anti-spam.
- Newsletter avec consentement.
- Blog et conseils automobiles.
- Produits associés et recommandations.
- Demande de pièce non référencée au catalogue.

---

## 19. Back-office et tableaux de bord

### 19.1 Tableau de bord
Afficher des indicateurs calculés à partir des données réelles :
- Chiffre d'affaires des pièces.
- Chiffre d'affaires des prestations.
- Commandes par statut.
- Paiements par statut.
- Nombre de clients.
- Rendez-vous du jour.
- Interventions en cours.
- Produits en rupture.
- Produits sous le seuil d'alerte.
- Top produits.
- Évolution des ventes.
- Répartition des ventes par période et catégorie.

Ne jamais afficher de données fictives en production.

### 19.2 Administration
- Gestion des produits et catégories.
- Gestion des marques et véhicules.
- Gestion des stocks.
- Gestion des fournisseurs.
- Gestion des commandes.
- Gestion des clients.
- Gestion des paiements et remboursements.
- Gestion des livraisons.
- Gestion des prestations.
- Gestion des rendez-vous.
- Gestion des devis.
- Gestion des interventions.
- Gestion des factures.
- Gestion du personnel.
- Gestion des rôles et permissions.
- Gestion des promotions.
- Gestion des pages et contenus.
- Gestion des notifications.
- Configuration des intégrations.
- Journaux d'audit.
- Exports et rapports.

---

## 20. Architecture technique cible

### 20.1 Technologies imposées / retenues
- Framework web : **Next.js**.
- Langage recommandé : TypeScript.
- Base de données : PostgreSQL.
- Stockage des images et fichiers : **Google Cloud Storage**.
- Paiement : **PawaPay**.
- SMS : **Twilio**, configurable.
- E-mail : service configurable, notamment **Twilio SendGrid** ou SMTP.
- WhatsApp : intégration via une API autorisée, à configurer.
- Architecture : monolithe modulaire au départ.

### 20.2 Architecture applicative
L'IA doit proposer et documenter la meilleure organisation Next.js en fonction de la version retenue. Utiliser les conventions modernes de Next.js, notamment l'App Router si compatible avec les besoins.

Séparer clairement :
- Interface publique.
- Espace client.
- Back-office.
- Logique métier côté serveur.
- Accès aux données.
- Adaptateurs de services externes.
- Tâches asynchrones et traitements de webhooks.

Ne pas exposer les accès à la base de données ou les secrets dans le code client.

### 20.3 Modules métier recommandés
- auth
- users
- roles-permissions
- customers
- addresses
- vehicles
- automotive-brands
- product-categories
- products
- product-compatibility
- inventory
- suppliers
- purchasing
- cart
- orders
- payments
- pawapay
- refunds
- deliveries
- services
- appointments
- quotations
- interventions
- invoices
- promotions
- reviews
- notifications
- email-provider
- sms-provider
- whatsapp-provider
- media-storage
- reports
- audit-logs
- settings
- content/blog

### 20.4 Base de données
Concevoir un modèle relationnel PostgreSQL normalisé et documenté. Prévoir notamment les entités :
- User, Role, Permission, UserRole.
- CustomerProfile, Address.
- Vehicle, VehicleBrand, VehicleModel, EngineVariant.
- Product, ProductImage, Category, ProductBrand, SKU.
- ProductCompatibility.
- Warehouse ou StockLocation si multi-dépôt activé.
- InventoryItem, StockMovement, StockReservation.
- Supplier, PurchaseOrder, PurchaseOrderLine, GoodsReceipt.
- Cart, CartItem.
- Order, OrderItem, OrderStatusHistory.
- Payment, PaymentEvent, Refund.
- Delivery, DeliveryZone, DeliveryStatusHistory.
- GarageService, Appointment, AppointmentStatusHistory.
- Quote, QuoteLine, QuoteRevision.
- Intervention, InterventionTask, InterventionPart, InterventionMedia.
- Invoice, InvoiceLine, CreditNote.
- Promotion, Coupon, Review, Favorite.
- NotificationTemplate, Notification, NotificationAttempt, ProviderConfiguration.
- MediaAsset.
- AuditLog.
- SiteSetting.

Le schéma final doit éviter les doublons, prévoir les index, les contraintes d'intégrité et les suppressions logiques lorsque l'historique commercial doit être conservé.

### 20.5 Images et fichiers – Google Cloud Storage
- Stocker les images produits, images de prestations, photos de véhicules et médias d'intervention dans Google Cloud Storage.
- Ne pas enregistrer les fichiers binaires dans PostgreSQL.
- Enregistrer en base les métadonnées et références nécessaires : clé objet, bucket, type MIME, taille, dimensions, propriétaire, date et contexte.
- Utiliser des accès privés par défaut pour les documents et médias sensibles.
- Pour les ressources publiques, choisir une stratégie d'accès public ou de diffusion contrôlée documentée.
- Utiliser des URL signées à durée limitée pour les fichiers privés.
- Ne jamais exposer les clés de service Google Cloud dans le navigateur.
- Utiliser un compte de service avec permissions minimales.
- Valider type MIME, taille et extension côté serveur.
- Renommer les objets avec des identifiants non prédictibles.
- Prévoir suppression, remplacement, optimisation et miniatures.
- Prévoir une politique de conservation et de sauvegarde adaptée.
- Configurer CORS uniquement pour les origines nécessaires.

### 20.6 API et intégrations
- Définir des contrats API cohérents et documentés.
- Utiliser validation de schéma côté serveur.
- Documenter les endpoints.
- Prévoir versionnement si l'API est destinée à des clients externes.
- Centraliser les erreurs.
- Encapsuler PawaPay, Twilio, SendGrid et WhatsApp dans des adaptateurs.
- Prévoir Sandbox, configuration et tests d'intégration.

### 20.7 Tâches asynchrones
Prévoir un mécanisme fiable pour :
- Envoi des notifications.
- Relance des opérations en échec.
- Expiration des réservations de stock.
- Traitement des webhooks.
- Génération de rapports.
- Rappels de rendez-vous.
- Relances autorisées.

Le choix du système de queue et de planification doit être justifié selon l'hébergement et le volume attendu.

---

## 21. Sécurité, confidentialité et conformité

- HTTPS obligatoire.
- Gestion sécurisée des sessions et cookies.
- Hashage robuste des mots de passe.
- MFA pour les comptes administrateurs si possible.
- Contrôle d'accès côté serveur.
- Validation et assainissement des entrées.
- Protection contre XSS, CSRF, injections et abus d'API.
- Rate limiting.
- Protection contre les tentatives de connexion automatisées.
- Secrets dans un gestionnaire de secrets ou variables d'environnement sécurisées.
- Journaux d'audit pour les opérations sensibles.
- Sauvegardes et procédure de restauration testée.
- Politique de conservation des données.
- Export et suppression des données personnelles selon les obligations applicables.
- Consentement pour les communications marketing.
- Gestion des désinscriptions SMS/e-mail/WhatsApp.
- Accès minimal aux données des clients.
- Séparation des environnements développement, test et production.

Faire vérifier les obligations applicables au Gabon en matière de protection des données, de commerce électronique, de facturation, de fiscalité et de paiements avant la mise en production. Ne pas prétendre à une conformité juridique sans validation.

---

## 22. Exigences non fonctionnelles

### Performance
- Pages rapides et optimisées.
- Images responsives et compressées.
- Pagination des catalogues.
- Chargement différé des médias non essentiels.
- Cache adapté sans exposer des données privées.
- Requêtes SQL optimisées.

### Accessibilité
- Navigation clavier.
- Contrastes suffisants.
- Labels de formulaires.
- Textes alternatifs des images.
- Messages d'erreur compréhensibles.

### Responsive
- Mobile-first.
- Compatibilité avec les navigateurs modernes.
- Parcours d'achat utilisable sur connexion mobile.
- Boutons et formulaires adaptés aux écrans tactiles.

### Fiabilité
- Transactions de base de données pour les opérations critiques.
- Idempotence des webhooks et paiements.
- Journalisation.
- Surveillance des erreurs.
- Sauvegardes.
- Gestion des indisponibilités des fournisseurs externes.

---

## 23. Règles métier essentielles

1. Un montant de commande est recalculé côté serveur.
2. Le client ne peut pas imposer le prix, la remise ou les frais de livraison.
3. Une commande n'est payée qu'après confirmation fiable du prestataire.
4. Une notification de paiement peut être reçue plusieurs fois : son traitement doit être idempotent.
5. Une transaction en attente ne doit pas être traitée comme un paiement réussi.
6. Le stock disponible tient compte des réservations actives.
7. Les mouvements de stock sont historisés.
8. Une pièce utilisée dans une intervention est liée à cette intervention.
9. Un devis accepté conserve sa version et son montant validés.
10. Toute modification sensible d'une commande, d'un paiement, d'un stock ou d'une facture est traçable.
11. Les notifications marketing sont séparées des notifications transactionnelles.
12. Les compatibilités pièces/véhicules ne doivent être affichées comme certaines que si elles sont validées.
13. Les tarifs, délais, politiques de retour, garanties et taxes sont configurables et doivent être fournis ou validés par l'entreprise.
14. Les statuts et transitions doivent être contrôlés côté serveur.
15. Les données d'historique commercial ne doivent pas être supprimées par une suppression ordinaire de produit ou de compte.

---

## 24. Phasage recommandé

### Phase 0 – Cadrage et conception
- Questions métier restantes.
- Architecture technique.
- Schéma de données.
- Wireframes et design system.
- Définition des règles de paiement et de stock.
- Validation des opérateurs PawaPay disponibles au Gabon.
- Vérification des comptes et identifiants de production des fournisseurs.

### Phase 1 – MVP e-commerce
- Site public et identité visuelle.
- Catalogue et recherche.
- Produits et compatibilités de base.
- Panier et checkout.
- Compte client et commande invité configurable.
- Paiement PawaPay.
- Gestion de stock.
- Retrait et livraison.
- Administration des produits, commandes, clients et paiements.
- Factures / reçus selon règles validées.
- Notifications e-mail et SMS.
- Images dans Google Cloud Storage.

### Phase 2 – Gestion du garage
- Prestations.
- Rendez-vous.
- Devis.
- Interventions.
- Affectation des mécaniciens.
- Pièces consommées.
- Facturation atelier.
- Historique véhicule.

### Phase 3 – Croissance et fidélisation
- Programme de fidélité.
- Avis.
- Promotions avancées.
- Relance de paniers abandonnés.
- WhatsApp.
- Recherche VIN si source fiable.
- Recherche assistée par photo.
- Carnet d'entretien.
- Analyses avancées.

Les lots peuvent être ajustés, mais les dépendances doivent être respectées.

---

## 25. Critères d'acceptation principaux

Le produit ne peut être considéré comme prêt pour sa première mise en production que si les scénarios suivants sont validés :

### E-commerce
- Un administrateur crée un produit avec image stockée dans Google Cloud Storage.
- Un visiteur recherche et consulte le produit.
- Un client ajoute un produit au panier et passe commande.
- Le serveur recalcule les montants.
- Le stock est réservé et mis à jour selon la règle définie.
- Le client choisit un mode de réception.
- Le paiement PawaPay est initié côté serveur.
- Un paiement confirmé met à jour la commande une seule fois.
- Un paiement échoué ne marque pas la commande comme payée.
- Le client consulte le statut de sa commande.

### Garage
- Un client enregistre un véhicule.
- Il demande un rendez-vous.
- Le garage confirme ou propose un autre créneau.
- Le garage établit un devis.
- Le client accepte ou refuse le devis.
- Une intervention est créée et suivie.
- Les pièces utilisées sont tracées dans le stock.
- Une facture est générée selon les règles configurées.

### Notifications
- Un événement déclenche le bon modèle de notification.
- Le canal peut être activé ou désactivé.
- Un fournisseur peut être remplacé par configuration/adaptateur.
- Les échecs sont journalisés.
- Les notifications marketing respectent le consentement.

### Administration et sécurité
- Chaque rôle ne voit que les modules et actions autorisés.
- Les actions sensibles sont auditées.
- Les secrets ne sont pas accessibles depuis le navigateur.
- Les erreurs d'intégration n'entraînent pas de faux succès.
- Les sauvegardes et la restauration sont testées.

---

## 26. Livrables attendus de l'IA

L'IA doit produire progressivement :

1. Cahier d'architecture technique.
2. Diagramme d'architecture.
3. Diagramme de cas d'utilisation.
4. Modèle conceptuel et logique de données.
5. Schéma PostgreSQL et migrations.
6. Design system et maquettes des principaux écrans.
7. Structure du projet Next.js.
8. Implémentation des modules par lots.
9. Documentation des API.
10. Adaptateur PawaPay et documentation de configuration.
11. Adaptateurs SMS, e-mail et WhatsApp.
12. Intégration Google Cloud Storage.
13. Tests automatisés.
14. Fichier d'exemple des variables d'environnement sans secrets réels.
15. Guide d'installation et de déploiement.
16. Guide d'administration.
17. Rapport des fonctionnalités terminées et restantes.

### Mode de travail attendu
- Ne pas générer toute l'application en un seul bloc non vérifié.
- Commencer par analyser le cahier des charges et relever les ambiguïtés.
- Proposer le modèle de données et les flux critiques.
- Faire valider l'architecture avant l'implémentation.
- Développer un module à la fois.
- Tester chaque module avant de passer au suivant.
- Maintenir une liste des exigences et leur état : à faire, en cours, testé, validé.
- Ne pas remplacer une intégration réelle par une simulation en production.
- Utiliser des données fictives uniquement dans les environnements de développement et de démonstration.

---

## 27. Informations à fournir ou confirmer par l'entreprise

Ces éléments ne doivent pas être inventés par l'IA :
- Adresse exacte et coordonnées du garage.
- Horaires d'ouverture.
- Logo source haute définition et fichiers de marque.
- Coordonnées téléphoniques et e-mail officiels.
- Zones de livraison.
- Tarifs de livraison.
- Politique de retour et remboursement.
- Conditions de garantie.
- Tarifs et durées des prestations.
- Liste réelle des produits et fournisseurs.
- Règles fiscales et de facturation validées.
- Compte marchand PawaPay et méthodes/opérateurs activés au Gabon.
- Comptes et identifiants Twilio / SendGrid ou fournisseur e-mail choisi.
- Compte et autorisations WhatsApp Business.
- Environnement Google Cloud, bucket, région et permissions.
- Hébergement Next.js et environnement de production.
- Politique de réservation de stock et d'annulation.
- Politique de rendez-vous et capacité du garage.

---

## 28. Résumé exécutif

RAPIDE SERVICES AUTO doit devenir une plateforme web e-commerce automobile complète, avec un espace client et un back-office intégré pour gérer le commerce de pièces détachées et les activités du garage.

**Technologies retenues :**
- Next.js / TypeScript.
- PostgreSQL.
- Google Cloud Storage pour les images et fichiers.
- PawaPay pour les paiements Mobile Money au Gabon, sous réserve des méthodes effectivement activées.
- Twilio pour les SMS, configurable.
- E-mail configurable, notamment Twilio SendGrid ou SMTP.
- WhatsApp via une intégration autorisée et configurable.

**Identité :**
- Nom : RAPIDE SERVICES AUTO.
- Slogan : « Votre véhicule, notre priorité ! »
- Bleu `#0646B8`, orange `#F47721`, jaune `#FFD21C`, blanc `#FFFFFF`.
- Univers industriel, technique, moderne et professionnel.

Le résultat attendu est une application fiable, évolutive, responsive, sécurisée et réellement exploitable par le garage, pas uniquement une maquette visuelle.
