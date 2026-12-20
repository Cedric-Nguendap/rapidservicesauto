/**
 * Services externes configurables dans le back-office (Paramètres › Intégrations).
 * Partagé par le serveur et l'écran d'administration : aucune valeur secrète ici.
 */

export type IntegrationCode = 'storage' | 'email' | 'sms' | 'whatsapp' | 'payment';

export interface IntegrationField {
  name: string;
  label: string;
  hint?: string;
  type: 'text' | 'number' | 'switch' | 'secret' | 'secret-textarea' | 'select';
  required?: boolean;
  options?: { value: string; label: string }[];
  placeholder?: string;
}

export interface IntegrationDriver {
  code: string;
  label: string;
  description: string;
  fields: IntegrationField[];
}

export interface IntegrationDefinition {
  code: IntegrationCode;
  title: string;
  description: string;
  /** Pilote utilisé tant que rien n'est configuré. */
  defaultDriver: string;
  drivers: IntegrationDriver[];
}

export const PAWAPAY_URLS = { sandbox: 'https://api.sandbox.pawapay.io', production: 'https://api.pawapay.io' } as const;

export const INTEGRATIONS: Record<IntegrationCode, IntegrationDefinition> = {
  storage: {
    code: 'storage',
    title: 'Stockage des fichiers',
    description: 'Photos des produits, des véhicules, des demandes et des livraisons.',
    defaultDriver: 'local',
    drivers: [
      {
        code: 'local', label: 'Serveur', fields: [],
        description: 'Les fichiers sont enregistrés dans un dossier du serveur (sauvegardez-le avec la base de données).',
      },
      {
        code: 'gcs', label: 'Google Cloud Storage',
        description: 'Les fichiers sont envoyés dans vos compartiments Google Cloud. Les fichiers déjà enregistrés sur le serveur restent accessibles.',
        fields: [
          { name: 'projectId', label: 'Identifiant du projet', type: 'text', placeholder: 'mon-projet-123' },
          { name: 'publicBucket', label: 'Compartiment public', hint: 'Images du catalogue, lisibles par tous.', type: 'text', required: true },
          { name: 'privateBucket', label: 'Compartiment privé', hint: 'Photos des clients et documents internes.', type: 'text', required: true },
          {
            name: 'credentials', label: 'Clé du compte de service (JSON)', type: 'secret-textarea',
            hint: 'Contenu du fichier JSON téléchargé depuis Google Cloud (IAM › Comptes de service). Laisser vide pour conserver la clé enregistrée.',
          },
        ],
      },
    ],
  },
  email: {
    code: 'email',
    title: 'E-mails',
    description: 'Confirmations de commande, rendez-vous, factures, newsletter.',
    defaultDriver: 'off',
    drivers: [
      { code: 'off', label: 'Désactivé', fields: [], description: 'Aucun e-mail n’est envoyé.' },
      {
        code: 'smtp', label: 'Serveur SMTP',
        description: 'Fonctionne avec Brevo, SendGrid, Mailgun, Gmail professionnel ou le serveur de votre hébergeur.',
        fields: [
          { name: 'host', label: 'Serveur', type: 'text', required: true, placeholder: 'smtp-relay.brevo.com' },
          { name: 'port', label: 'Port', type: 'number', required: true, placeholder: '587' },
          { name: 'secure', label: 'Connexion chiffrée dès l’ouverture (port 465)', type: 'switch' },
          { name: 'user', label: 'Identifiant', type: 'text' },
          { name: 'password', label: 'Mot de passe', type: 'secret', hint: 'Laisser vide pour conserver le mot de passe enregistré.' },
          { name: 'from', label: 'Expéditeur', type: 'text', required: true, placeholder: 'Rapide Services Auto <contact@rapideservicesauto.com>' },
        ],
      },
    ],
  },
  sms: {
    code: 'sms',
    title: 'SMS',
    description: 'Commande prête, rappels de rendez-vous, codes de retrait.',
    defaultDriver: 'off',
    drivers: [
      { code: 'off', label: 'Désactivé', fields: [], description: 'Aucun SMS n’est envoyé.' },
      {
        code: 'twilio', label: 'Twilio', description: 'Envoi des SMS par votre compte Twilio.',
        fields: [
          { name: 'accountSid', label: 'Account SID', type: 'text', required: true, placeholder: 'AC…' },
          { name: 'authToken', label: 'Auth Token', type: 'secret', hint: 'Laisser vide pour conserver le jeton enregistré.' },
          { name: 'from', label: 'Expéditeur', type: 'text', required: true, hint: 'Numéro Twilio (+1…), nom d’expéditeur autorisé ou Messaging Service (MG…).' },
        ],
      },
    ],
  },
  whatsapp: {
    code: 'whatsapp',
    title: 'WhatsApp',
    description: 'Suivi des commandes, rendez-vous, devis et factures, avec le document joint.',
    defaultDriver: 'off',
    drivers: [
      { code: 'off', label: 'Désactivé', fields: [], description: 'Aucun message WhatsApp n’est envoyé.' },
      {
        code: 'nufisend', label: 'NufiSend',
        description: 'Le numéro WhatsApp se connecte d’abord dans NufiSend. Enregistrez ensuite la clé, puis synchronisez les modèles dans Notifications › WhatsApp.',
        fields: [
          { name: 'apiKey', label: 'Clé d’organisation', type: 'secret', required: true, placeholder: 'nfs_org_…', hint: 'NufiSend › API NufiSend. Laisser vide pour conserver la clé enregistrée.' },
        ],
      },
    ],
  },
  payment: {
    code: 'payment',
    title: 'Paiement Mobile Money',
    description: 'Paiement en ligne Airtel Money et Moov Money par PawaPay.',
    defaultDriver: 'off',
    drivers: [
      { code: 'off', label: 'Désactivé', fields: [], description: 'Le paiement Mobile Money en ligne n’est pas proposé aux clients.' },
      {
        code: 'pawapay', label: 'PawaPay', description: 'Les paiements sont toujours revérifiés auprès de PawaPay avant d’être validés.',
        fields: [
          {
            name: 'environment', label: 'Environnement', type: 'select', required: true,
            options: [{ value: 'sandbox', label: 'Bac à sable (essais)' }, { value: 'production', label: 'Production (vrais paiements)' }],
          },
          { name: 'apiToken', label: 'Jeton d’API', type: 'secret', hint: 'Tableau de bord PawaPay › API tokens. Laisser vide pour conserver le jeton enregistré.' },
        ],
      },
    ],
  },
};

export const INTEGRATION_CODES = Object.keys(INTEGRATIONS) as IntegrationCode[];
export const isIntegrationCode = (code: string): code is IntegrationCode => Object.hasOwn(INTEGRATIONS, code);
export const isSecretField = (field: IntegrationField) => field.type === 'secret' || field.type === 'secret-textarea';
