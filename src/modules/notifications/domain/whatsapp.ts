import { EVENTS, type EventCode } from './events';

/**
 * Modèles WhatsApp. Meta n'accepte que des textes approuvés à l'avance, avec des variables numérotées
 * ({{1}}, {{2}}…). Ici les textes s'écrivent avec nos variables nommées ({{name}}), comme les e-mails et les
 * SMS ; la numérotation est calculée, et l'ordre des variables est gardé avec l'association modèle ↔ événement.
 */
export type AttachmentKind = 'receipt' | 'invoice' | 'quote';

interface WhatsAppMessage {
  body: string;
  category?: 'MARKETING';
  /** Libellé du bouton qui ouvre l'adresse `url` de l'événement. */
  button?: string;
  /** Document joint : un second modèle, avec en-tête « document », est alors prévu. */
  file?: { kind: AttachmentKind; body: string };
}

/** Textes proposés. Les codes de sécurité restent par SMS et les alertes de l'équipe par e-mail. */
const MESSAGES: Partial<Record<EventCode, WhatsAppMessage>> = {
  'order.placed': { body: 'Bonjour {{name}}, votre commande {{number}} est bien enregistrée. Montant : {{total}}. Merci de votre confiance.', button: 'Suivre ma commande' },
  'payment.succeeded': {
    body: 'Bonjour {{name}}, nous avons bien reçu votre paiement de {{amount}} pour {{number}}. Merci de votre confiance.', button: 'Voir le détail',
    file: { kind: 'receipt', body: 'Bonjour {{name}}, nous avons bien reçu votre paiement de {{amount}} pour {{number}}. Votre reçu est joint à ce message.' },
  },
  'payment.failed': { body: 'Bonjour {{name}}, le paiement de {{number}} n’a pas abouti. Motif : {{reason}}. Rien n’est perdu, vous pouvez le relancer.', button: 'Relancer le paiement' },
  'payment.refunded': { body: 'Bonjour {{name}}, un remboursement de {{amount}} a été effectué pour {{number}}. Merci de votre compréhension.' },
  'order.preparing': { body: 'Bonjour {{name}}, votre commande {{number}} est en cours de préparation.', button: 'Suivre ma commande' },
  'order.ready': { body: 'Bonjour {{name}}, votre commande {{number}} vous attend au garage. Code de retrait : {{code}}. Présentez-le au comptoir.', button: 'Voir ma commande' },
  'order.shipped': { body: 'Bonjour {{name}}, votre commande {{number}} est en route. Code à donner au livreur : {{code}}. Ne le donnez qu’à la remise.', button: 'Suivre ma commande' },
  'order.completed': { body: 'Bonjour {{name}}, votre commande {{number}} vous a été remise. Merci de votre confiance.', button: 'Voir ma commande' },
  'order.cancelled': { body: 'Bonjour {{name}}, votre commande {{number}} est annulée. Motif : {{reason}}. Notre équipe reste à votre disposition.' },
  'return.status': { body: 'Bonjour {{name}}, votre demande de retour {{number}} pour la commande {{order}} a été mise à jour. État : {{status}}. Message : {{note}}. Merci.', button: 'Voir ma commande' },
  'stock.back': { body: 'Bonjour, l’article que vous attendiez est de nouveau disponible : {{product}}. Commandez-le avant la prochaine rupture.', button: 'Voir l’article' },
  'request.received': { body: 'Bonjour {{name}}, nous avons bien reçu votre demande {{number}}. Notre équipe vous répondra rapidement.' },
  'request.answered': { body: 'Bonjour {{name}}, voici la réponse à votre demande {{number}} : {{message}}. L’équipe Rapide Services Auto.' },
  'appointment.requested': { body: 'Bonjour {{name}}, votre demande de rendez-vous {{number}} pour le {{date}} est reçue. Le garage va la confirmer.', button: 'Voir mon rendez-vous' },
  'appointment.confirmed': { body: 'Bonjour {{name}}, votre rendez-vous {{number}} est confirmé pour le {{date}}. À bientôt au garage.', button: 'Voir mon rendez-vous' },
  'appointment.changed': { body: 'Bonjour {{name}}, du nouveau sur votre rendez-vous {{number}} : {{detail}}. Merci de votre compréhension.', button: 'Voir mon rendez-vous' },
  'appointment.reminder': { body: 'Bonjour {{name}}, nous vous attendons au garage le {{date}} pour votre rendez-vous {{number}}. À bientôt.' },
  'quote.sent': {
    body: 'Bonjour {{name}}, votre devis {{number}} de {{total}} est disponible. Il est valable jusqu’au {{validUntil}}. Vous pouvez y répondre en ligne.', button: 'Voir le devis',
    file: { kind: 'quote', body: 'Bonjour {{name}}, vous trouverez ci-joint votre devis {{number}} de {{total}}. Il est valable jusqu’au {{validUntil}}. Vous pouvez y répondre en ligne.' },
  },
  'intervention.status': { body: 'Bonjour {{name}}, l’intervention {{number}} sur votre véhicule {{vehicle}} avance. Étape actuelle : {{status}}. Nous vous tenons informé.', button: 'Suivre l’intervention' },
  'intervention.ready': { body: 'Bonjour {{name}}, votre véhicule {{vehicle}} est prêt (intervention {{number}}). Vous pouvez venir le récupérer au garage.', button: 'Voir l’intervention' },
  'invoice.issued': {
    body: 'Bonjour {{name}}, votre facture {{number}} de {{total}} est disponible. Merci de votre confiance.', button: 'Voir la facture',
    file: { kind: 'invoice', body: 'Bonjour {{name}}, vous trouverez ci-jointe votre facture {{number}} de {{total}}. Merci de votre confiance.' },
  },
  'invoice.payment_reminder': {
    body: 'Bonjour {{name}}, il reste {{due}} à régler sur votre facture {{number}} (échéance : {{dueDate}}). Vous pouvez payer par Mobile Money ou au garage. Si c’est déjà fait, merci de ne pas tenir compte de ce message.',
    button: 'Payer la facture',
  },
  'marketing.maintenance_due': { category: 'MARKETING', body: 'Bonjour {{name}}, un entretien est à prévoir pour votre véhicule {{vehicle}} : {{task}}. Prenez rendez-vous en quelques clics.', button: 'Prendre rendez-vous' },
};

export const WHATSAPP_EVENTS = Object.keys(MESSAGES) as EventCode[];
export const hasWhatsApp = (event: string): event is EventCode => Object.hasOwn(MESSAGES, event);
/** Document que l'événement peut joindre, s'il y en a un. */
export const attachmentOf = (event: EventCode): AttachmentKind | null => MESSAGES[event]?.file?.kind ?? null;

export const TEMPLATE_LANGUAGE = 'fr';
const FOOTER = 'Rapide Services Auto';
/** Limite de Meta pour le texte complet, variables remplacées. */
export const MAX_BODY = 1024;

const EXAMPLES: Record<string, string> = {
  name: 'Awa Ndong', number: 'CMD-2026-00125', total: '45 000 FCFA', amount: '45 000 FCFA', code: '482 913', reason: 'solde insuffisant', order: 'CMD-2026-00125',
  status: 'en cours', note: 'Rapportez la pièce au comptoir', product: 'Plaquettes de frein avant', message: 'la pièce est disponible', date: 'lundi 15 janvier à 10 h',
  detail: 'le garage propose le mardi 16 janvier à 9 h', validUntil: '31 janvier 2027', vehicle: 'Toyota Hilux', task: 'vidange',
  due: '12 000 FCFA', dueDate: '15 janvier 2027',
};
export const exampleOf = (variable: string) => EXAMPLES[variable] ?? 'exemple';

/** Noms lisibles des données, pour associer un modèle créé dans NufiSend. */
export const VARIABLE_LABELS: Record<string, string> = {
  name: 'Nom du client', number: 'Numéro du document', total: 'Montant total', amount: 'Montant payé ou remboursé', code: 'Code de remise', reason: 'Motif', order: 'Numéro de commande',
  status: 'État', note: 'Message du garage', product: 'Article', message: 'Réponse du garage', date: 'Date et heure', detail: 'Détail du changement', validUntil: 'Date de validité',
  vehicle: 'Véhicule', task: 'Entretien à faire', due: 'Reste à payer', dueDate: 'Échéance de paiement', url: 'Lien de suivi', unsubscribeUrl: 'Lien de désabonnement',
};

const VARIABLE = /\{\{\s*(\w+)\s*\}\}/g;

/** « Bonjour {{name}} » → « Bonjour {{1}} » + [« name »]. */
export function toNumbered(text: string): { body: string; variables: string[] } {
  const variables: string[] = [];
  const body = text.trim().replace(VARIABLE, (_, name: string) => `{{${variables.push(name)}}}`);
  return { body, variables };
}

/** Inverse de `toNumbered` ; une variable sans correspondance garde son numéro. */
export const toNamed = (body: string, variables: readonly string[]) =>
  body.replace(VARIABLE, (all, n: string) => (variables[Number(n) - 1] ? `{{${variables[Number(n) - 1]}}}` : all));

/** Règles de Meta vérifiables avant l'envoi : évite un refus après des heures d'attente. */
export function bodyProblem(text: string, allowed: readonly string[]): string | null {
  const body = text.replace(/\r\n/g, '\n').trim();
  const names = [...body.matchAll(VARIABLE)].map((m) => m[1]!);
  const unknown = names.filter((n) => !allowed.includes(n));
  if (unknown.length) return `Variable inconnue : ${unknown.join(', ')}. Variables possibles : ${allowed.join(', ')}.`;
  if (new Set(names).size !== names.length) return 'Chaque variable ne peut être utilisée qu’une fois.';
  if (/^\{\{/.test(body) || /\}\}[\s.,;:!?]*$/.test(body)) return 'Meta refuse un texte qui commence ou se termine par une variable.';
  if (/\}\}\s*\{\{/.test(body)) return 'Deux variables doivent être séparées par du texte.';
  if (/\n{3,}/.test(body)) return 'Deux retours à la ligne de suite au maximum.';
  if (body.length > MAX_BODY) return `Texte trop long (${MAX_BODY} caractères au maximum).`;
  return null;
}

export interface DefaultTemplate {
  event: EventCode;
  withFile: boolean;
  name: string;
  category: 'UTILITY' | 'MARKETING';
  body: string;
  variables: string[];
  headerFormat: 'NONE' | 'DOCUMENT';
  footer: string;
  buttons: { type: 'URL'; text: string; url: string }[];
}

/** Modèles que l'application soumet elle-même. Le bouton ouvre le site : l'adresse fait partie du texte approuvé. */
export function defaultTemplates(appUrl: string): DefaultTemplate[] {
  return WHATSAPP_EVENTS.flatMap((event) => {
    const message = MESSAGES[event]!;
    const build = (text: string, withFile: boolean): DefaultTemplate => ({
      event, withFile, name: `rsa_${event.replace('.', '_')}${withFile ? '_pdf' : ''}`, category: message.category ?? 'UTILITY', ...toNumbered(text),
      headerFormat: withFile ? 'DOCUMENT' : 'NONE', footer: FOOTER,
      buttons: message.button ? [{ type: 'URL', text: message.button, url: `${appUrl}/{{1}}` }] : [],
    });
    return [build(message.body, false), ...(message.file ? [build(message.file.body, true)] : [])];
  });
}

/** Valeur acceptée par WhatsApp : une seule ligne, jamais vide, sans accolades (interprétées par le fournisseur). */
export const cleanValue = (value: string | undefined) => (value ?? '').replace(/\s+/g, ' ').replace(/\{(?=\{)/g, '{ ').trim() || '—';

/** Fin de l'adresse du bouton ; `null` si l'adresse n'appartient pas au site approuvé avec le modèle. */
export function urlSuffix(buttonUrl: string, url: string | undefined): string | null {
  const prefix = buttonUrl.split('{{1}}')[0]!;
  return url?.startsWith(prefix) && url.length > prefix.length ? url.slice(prefix.length) : null;
}

/** Modèle utilisable dans l'emplacement « avec » ou « sans » fichier. */
export const fitsSlot = (headerFormat: string, withFile: boolean) => (withFile ? headerFormat === 'DOCUMENT' : headerFormat === 'NONE' || headerFormat === 'TEXT');

export const variablesOf = (event: EventCode): readonly string[] => EVENTS[event].variables;
