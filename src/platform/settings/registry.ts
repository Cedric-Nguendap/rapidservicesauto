import { z } from 'zod';

/**
 * Registre des paramètres métier administrables.
 *
 * Règle du cahier des charges (§1, §23-13) : ne jamais inventer de tarifs, délais ou politiques.
 * - `default` n'est renseigné que pour les interrupteurs neutres (activer/désactiver une option).
 * - Les valeurs métier (durées de réservation, numéro WhatsApp…) n'ont PAS de valeur par défaut :
 *   elles apparaissent « à renseigner » dans le back-office tant que l'entreprise ne les a pas saisies.
 */

export type SettingGroup =
  | 'commande' | 'paiement' | 'stock' | 'contact' | 'facturation' | 'notifications' | 'garage' | 'fidelite';

export interface SettingDefinition<S extends z.ZodType = z.ZodType> {
  schema: S;
  label: string;
  description: string;
  group: SettingGroup;
  /** Valeur appliquée tant que l'admin n'a rien saisi. Absente = paramètre « à renseigner ». */
  default?: z.infer<S>;
}

const define = <S extends z.ZodType>(definition: SettingDefinition<S>) => definition;

export const settingsRegistry = {
  'checkout.guest_enabled': define({
    schema: z.boolean(),
    label: 'Commande sans compte',
    description: 'Autorise les visiteurs à commander sans créer de compte (téléphone obligatoire).',
    group: 'commande',
    default: true,
  }),
  'fulfillment.pickup_enabled': define({
    schema: z.boolean(),
    label: 'Retrait au garage',
    description: 'Propose le retrait de la commande au garage.',
    group: 'commande',
    default: true,
  }),
  'fulfillment.delivery_enabled': define({
    schema: z.boolean(),
    label: 'Livraison',
    description: 'Propose la livraison à domicile (zones et frais configurés séparément).',
    group: 'commande',
    default: false,
  }),
  'payment.methods': define({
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
    schema: z.number().int().min(5).max(24 * 60),
    label: 'Réservation du stock pendant un paiement en ligne (minutes)',
    description:
      'Durée pendant laquelle les articles restent réservés pendant le paiement Mobile Money. Doit dépasser le délai d’expiration PawaPay.',
    group: 'stock',
  }),
  'stock.offline_payment_reservation_hours': define({
    schema: z.number().int().min(1).max(30 * 24),
    label: 'Réservation du stock pour paiement à la caisse ou à la livraison (heures)',
    description:
      'Durée de réservation des articles d’une commande confirmée et non encore payée. À expiration, la commande est annulée et le stock libéré.',
    group: 'stock',
  }),
  'contact.whatsapp_number': define({
    schema: z
      .string()
      .regex(/^\+\d{8,15}$/, 'Format international attendu, ex. +241XXXXXXXX'),
    label: 'Numéro WhatsApp du garage',
    description: 'Numéro utilisé par les boutons « Écrire sur WhatsApp » (lien wa.me, sans intégration API).',
    group: 'contact',
  }),
  'billing.invoices_enabled': define({
    schema: z.boolean(),
    label: 'Émission de factures',
    description:
      'À activer uniquement après validation de la numérotation, des mentions légales et des taxes par l’entreprise et son conseil comptable.',
    group: 'facturation',
    default: false,
  }),
  'notifications.email_enabled': define({
    schema: z.boolean(),
    label: 'Envoi des e-mails',
    description: 'Coupe tous les e-mails, sauf ceux de sécurité (mot de passe, vérification).',
    group: 'notifications',
    default: true,
  }),
  'notifications.sms_enabled': define({
    schema: z.boolean(),
    label: 'Envoi des SMS',
    description: 'Coupe tous les SMS, sauf ceux de sécurité (codes de vérification).',
    group: 'notifications',
    default: true,
  }),
} as const satisfies Record<string, SettingDefinition>;

export type SettingKey = keyof typeof settingsRegistry;
export type SettingValue<K extends SettingKey> = z.infer<(typeof settingsRegistry)[K]['schema']>;

export function isSettingKey(key: string): key is SettingKey {
  return Object.hasOwn(settingsRegistry, key);
}
