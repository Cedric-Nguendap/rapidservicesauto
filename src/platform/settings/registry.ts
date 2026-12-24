import { z } from 'zod';

/**
 * Registre des paramètres métier administrables.
 *
 * Règle du cahier des charges (§1, §23-13) : ne jamais inventer de tarifs, délais ou politiques.
 * - `default` n'est renseigné que pour les interrupteurs neutres (activer/désactiver une option).
 * - Les valeurs métier (durées de réservation, numéro WhatsApp…) n'ont PAS de valeur par défaut :
 *   elles apparaissent « à renseigner » dans le back-office tant que l'entreprise ne les a pas saisies.
 */

export const SETTING_GROUPS = {
  contact: 'Entreprise et contact',
  commande: 'Commande et réception',
  paiement: 'Paiement',
  stock: 'Stock',
  garage: 'Garage et rendez-vous',
  facturation: 'Facturation',
  fidelite: 'Fidélité et avis',
  notifications: 'Notifications',
  securite: 'Sécurité',
} as const;
export type SettingGroup = keyof typeof SETTING_GROUPS;
export type SettingInput = 'switch' | 'number' | 'text' | 'textarea' | 'payment-methods';

export interface SettingDefinition<S extends z.ZodType = z.ZodType> {
  schema: S;
  label: string;
  description: string;
  group: SettingGroup;
  /** Champ affiché dans le back-office. */
  input: SettingInput;
  /** Valeur appliquée tant que l'admin n'a rien saisi. Absente = paramètre « à renseigner ». */
  default?: z.infer<S>;
}

const define = <S extends z.ZodType>(definition: SettingDefinition<S>) => definition;
const shortText = z.string().trim().min(1).max(200);
const longText = z.string().trim().min(1).max(3000);

export const settingsRegistry = {
  'company.legal_name': define({
    schema: shortText, input: 'text', group: 'contact',
    label: 'Raison sociale', description: 'Imprimée sur les reçus, devis et factures.',
  }),
  'company.tax_id': define({
    schema: shortText, input: 'text', group: 'contact',
    label: 'NIF', description: 'Numéro d’identification fiscale, imprimé sur les factures.',
  }),
  'company.trade_register': define({
    schema: shortText, input: 'text', group: 'contact',
    label: 'RCCM', description: 'Registre du commerce, imprimé sur les factures.',
  }),
  'contact.address': define({
    schema: shortText, input: 'text', group: 'contact',
    label: 'Adresse du garage', description: 'Affichée en haut du site, sur la page contact et les documents.',
  }),
  'contact.hours': define({
    schema: shortText, input: 'text', group: 'contact',
    label: 'Horaires affichés', description: 'Texte libre. Les créneaux de rendez-vous se règlent dans Garage › Planning.',
  }),
  'contact.phone': define({
    schema: z.string().regex(/^\+\d{8,15}$/, 'Format international attendu, ex. +241XXXXXXXX'), input: 'text', group: 'contact',
    label: 'Téléphone du garage', description: 'Format international, ex. +241XXXXXXXX.',
  }),
  'contact.email': define({
    schema: z.email('Adresse e-mail invalide'), input: 'text', group: 'contact',
    label: 'E-mail de contact', description: 'Affiché sur la page contact. Reçoit aussi les alertes de demandes clients.',
  }),
  'contact.map_url': define({
    schema: z.url({ protocol: /^https$/, error: 'Lien https attendu' }), input: 'text', group: 'contact',
    label: 'Lien vers la carte', description: 'Lien Google Maps ou OpenStreetMap du garage.',
  }),
  'reviews.enabled': define({
    schema: z.boolean(), input: 'switch', group: 'fidelite', default: true,
    label: 'Avis clients', description: 'Avis réservés aux clients ayant reçu l’article, publiés après modération.',
  }),
  'loyalty.enabled': define({
    schema: z.boolean(), input: 'switch', group: 'fidelite', default: false,
    label: 'Programme de fidélité', description: 'Nécessite les deux valeurs ci-dessous.',
  }),
  'loyalty.spend_per_point': define({
    schema: z.number().int().min(1).max(1_000_000), input: 'number', group: 'fidelite',
    label: 'Montant dépensé pour gagner 1 point (FCFA)', description: 'Calculé sur les commandes terminées, hors livraison.',
  }),
  'loyalty.point_value': define({
    schema: z.number().int().min(1).max(100_000), input: 'number', group: 'fidelite',
    label: 'Valeur d’un point en remise (FCFA)', description: 'Utilisée quand le client convertit ses points en code de réduction.',
  }),
  'loyalty.min_redeem_points': define({
    schema: z.number().int().min(1).max(1_000_000), input: 'number', group: 'fidelite',
    label: 'Points minimum par conversion', description: 'Vide = conversion possible dès 1 point.',
  }),
  'loyalty.voucher_days': define({
    schema: z.number().int().min(1).max(3650), input: 'number', group: 'fidelite',
    label: 'Validité d’un bon fidélité (jours)', description: 'Vide = bon sans date d’expiration.',
  }),
  'marketing.cart_reminder_hours': define({
    schema: z.number().int().min(1).max(30 * 24), input: 'number', group: 'fidelite',
    label: 'Relance de panier abandonné après (heures)', description: 'Vide = aucune relance. Envoyée uniquement aux clients ayant accepté les messages commerciaux.',
  }),
  'marketing.maintenance_reminder_days': define({
    schema: z.number().int().min(1).max(90), input: 'number', group: 'fidelite',
    label: 'Rappel d’entretien (jours avant l’échéance)', description: 'Vide = aucun rappel. Envoyé uniquement aux clients ayant accepté les messages commerciaux.',
  }),
  'fulfillment.delivery_code_required': define({
    schema: z.boolean(), input: 'switch', group: 'commande', default: true,
    label: 'Code de remise à la livraison', description: 'Le livreur doit saisir le code reçu par le client pour valider la livraison.',
  }),
  'returns.window_days': define({
    schema: z.number().int().min(1).max(365), input: 'number', group: 'commande',
    label: 'Délai de retour (jours)', description: 'Vide = les demandes de retour en ligne sont fermées.',
  }),
  'garage.booking_enabled': define({
    schema: z.boolean(), input: 'switch', group: 'garage', default: true,
    label: 'Prise de rendez-vous en ligne', description: 'Les créneaux proposés dépendent des horaires et postes saisis dans le planning.',
  }),
  'garage.slot_minutes': define({
    schema: z.number().int().min(5).max(240), input: 'number', group: 'garage',
    label: 'Pas des créneaux (minutes)', description: 'Intervalle entre deux heures de rendez-vous proposées.',
  }),
  'garage.min_notice_hours': define({
    schema: z.number().int().min(0).max(30 * 24), input: 'number', group: 'garage',
    label: 'Délai minimum avant un rendez-vous (heures)', description: 'S’applique à la réservation en ligne.',
  }),
  'garage.max_days_ahead': define({
    schema: z.number().int().min(1).max(365), input: 'number', group: 'garage',
    label: 'Réservation possible jusqu’à (jours)', description: 'Horizon du calendrier proposé aux clients.',
  }),
  'garage.cancel_notice_hours': define({
    schema: z.number().int().min(0).max(30 * 24), input: 'number', group: 'garage',
    label: 'Annulation en ligne jusqu’à (heures avant)', description: 'Vide = annulation en ligne possible jusqu’au rendez-vous.',
  }),
  'garage.reminder_hours': define({
    schema: z.number().int().min(1).max(14 * 24), input: 'number', group: 'garage',
    label: 'Rappel de rendez-vous (heures avant)', description: 'Vide = aucun rappel.',
  }),
  'quotes.validity_days': define({
    schema: z.number().int().min(1).max(365), input: 'number', group: 'garage',
    label: 'Validité des devis (jours)', description: 'Durée proposée par défaut à la création d’un devis.',
  }),
  'billing.vat_enabled': define({
    schema: z.boolean(), input: 'switch', group: 'facturation', default: false,
    label: 'Appliquer la TVA',
    description: 'Les prix saisis sont hors taxes. Activée : la TVA est ajoutée aux commandes, devis et factures, et la boutique affiche les prix TTC. Désactivée : le client paie le prix saisi, sans TVA.',
  }),
  'billing.vat_rate': define({
    // Taux légal gabonais (CGI) : valeur neutre tant que la TVA reste désactivée.
    schema: z.number().int().min(1).max(100), input: 'number', group: 'facturation', default: 18,
    label: 'Taux de TVA (%)', description: 'Taux appliqué quand la TVA est activée. Les documents déjà envoyés gardent le taux de leur émission.',
  }),
  'billing.payment_reminder_days': define({
    schema: z.number().int().min(1).max(90), input: 'number', group: 'facturation',
    label: 'Relance des factures impayées (jours)',
    description: 'Une relance part à l’échéance convenue (sans échéance : ce nombre de jours après la facture), puis tous les N jours, 3 fois au plus. Vide = aucune relance automatique.',
  }),
  'billing.legal_mentions': define({
    schema: longText, input: 'textarea', group: 'facturation',
    label: 'Mentions légales des factures', description: 'Imprimées en bas des factures et avoirs.',
  }),
  'checkout.guest_enabled': define({
    input: 'switch',
    schema: z.boolean(),
    label: 'Commande sans compte',
    description: 'Autorise les visiteurs à commander sans créer de compte (téléphone obligatoire).',
    group: 'commande',
    default: true,
  }),
  'fulfillment.pickup_enabled': define({
    input: 'switch',
    schema: z.boolean(),
    label: 'Retrait au garage',
    description: 'Propose le retrait de la commande au garage.',
    group: 'commande',
    default: true,
  }),
  'fulfillment.delivery_enabled': define({
    input: 'switch',
    schema: z.boolean(),
    label: 'Livraison',
    description: 'Propose la livraison à domicile (zones et frais configurés séparément).',
    group: 'commande',
    default: false,
  }),
  'payment.methods': define({
    input: 'payment-methods',
    schema: z
      .object({
        mobileMoneyOnline: z.boolean(),
        cashAtCounter: z.boolean(),
        cashOnDelivery: z.boolean(),
      })
      .refine((methods) => Object.values(methods).some(Boolean), {
        message: 'Au moins un moyen de paiement doit rester actif',
      }),
    label: 'Moyens de paiement',
    description: 'Moyens de paiement proposés au client lors de la commande.',
    group: 'paiement',
    default: { mobileMoneyOnline: true, cashAtCounter: true, cashOnDelivery: false },
  }),
  'stock.online_payment_reservation_minutes': define({
    input: 'number',
    schema: z.number().int().min(5).max(24 * 60),
    label: 'Réservation du stock pendant un paiement en ligne (minutes)',
    description:
      'Durée pendant laquelle les articles restent réservés pendant le paiement Mobile Money. Doit dépasser le délai d’expiration PawaPay.',
    group: 'stock',
  }),
  'stock.offline_payment_reservation_hours': define({
    input: 'number',
    schema: z.number().int().min(1).max(30 * 24),
    label: 'Réservation du stock pour paiement à la caisse ou à la livraison (heures)',
    description:
      'Durée de réservation des articles d’une commande confirmée et non encore payée. À expiration, la commande est annulée et le stock libéré.',
    group: 'stock',
  }),
  'contact.whatsapp_number': define({
    input: 'text',
    schema: z
      .string()
      .regex(/^\+\d{8,15}$/, 'Format international attendu, ex. +241XXXXXXXX'),
    label: 'Numéro WhatsApp du garage',
    description: 'Numéro utilisé par les boutons « Écrire sur WhatsApp » (lien wa.me, sans intégration API).',
    group: 'contact',
  }),
  'billing.invoices_enabled': define({
    input: 'switch',
    schema: z.boolean(),
    label: 'Émission de factures',
    description:
      'À activer uniquement après validation de la numérotation, des mentions légales et des taxes par l’entreprise et son conseil comptable.',
    group: 'facturation',
    default: false,
  }),
  'notifications.email_enabled': define({
    input: 'switch',
    schema: z.boolean(),
    label: 'Envoi des e-mails',
    description: 'Coupe tous les e-mails, sauf ceux de sécurité (mot de passe, vérification).',
    group: 'notifications',
    default: true,
  }),
  'notifications.sms_enabled': define({
    input: 'switch',
    schema: z.boolean(),
    label: 'Envoi des SMS',
    description: 'Coupe tous les SMS, sauf ceux de sécurité (codes de vérification).',
    group: 'notifications',
    default: true,
  }),
  'notifications.whatsapp_enabled': define({
    input: 'switch',
    schema: z.boolean(),
    label: 'Envoi des messages WhatsApp',
    description: 'Utilise les modèles approuvés de Notifications › WhatsApp. Sans modèle approuvé, le SMS est envoyé.',
    group: 'notifications',
    default: false,
  }),
  'notifications.whatsapp_keep_sms': define({
    input: 'switch',
    schema: z.boolean(),
    label: 'Envoyer aussi le SMS avec WhatsApp',
    description: 'Désactivé : le SMS ne part que si WhatsApp échoue.',
    group: 'notifications',
    default: false,
  }),
  // Réglé dans Paramètres › Sécurité ; sans choix enregistré, STAFF_MFA_REQUIRED s'applique.
  'security.two_factor_enabled': define({
    input: 'switch',
    schema: z.boolean(),
    label: 'Double authentification (OTP)',
    description: 'Demande un code à usage unique à la connexion, pour tous les comptes.',
    group: 'securite',
  }),
} as const satisfies Record<string, SettingDefinition>;

export type SettingKey = keyof typeof settingsRegistry;
export type SettingValue<K extends SettingKey> = z.infer<(typeof settingsRegistry)[K]['schema']>;

export function isSettingKey(key: string): key is SettingKey {
  return Object.hasOwn(settingsRegistry, key);
}
