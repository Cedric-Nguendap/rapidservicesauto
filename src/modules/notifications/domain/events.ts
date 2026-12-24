/**
 * Catalogue des événements notifiés (§17.3) et textes par défaut.
 * L'administrateur peut modifier chaque texte ou couper un canal ; ces valeurs servent de repli.
 * Les textes WhatsApp, approuvés par Meta, sont dans whatsapp.ts.
 * Variables : {{nom}} — remplacées à l'envoi, échappées dans la version HTML.
 */
export type Channel = 'email' | 'sms' | 'whatsapp';
export const CHANNEL_LABELS: Record<Channel, string> = { email: 'E-mail', sms: 'SMS', whatsapp: 'WhatsApp' };
export type Category = 'transactional' | 'security' | 'marketing';

export interface EventDefinition {
  label: string;
  category: Category;
  variables: readonly string[];
  email?: { subject: string; body: string };
  sms?: string;
}

const define = <T extends Record<string, EventDefinition>>(events: T) => events;

export const EVENTS = define({
  'account.created': {
    label: 'Création de compte', category: 'transactional', variables: ['name', 'url'],
    email: { subject: 'Bienvenue chez Rapide Services Auto', body: 'Bonjour {{name}},\n\nVotre compte est créé. Enregistrez votre véhicule pour voir directement les pièces compatibles.\n\n{{url}}' },
  },
  'account.verify_email': {
    label: 'Vérification e-mail', category: 'security', variables: ['name', 'url'],
    email: { subject: 'Confirmez votre adresse e-mail', body: 'Bonjour {{name}},\n\nConfirmez votre adresse en ouvrant ce lien :\n\n{{url}}\n\nSi vous n’êtes pas à l’origine de cette demande, ignorez ce message.' },
  },
  'account.phone_code': {
    label: 'Code de vérification téléphone', category: 'security', variables: ['code'],
    sms: 'Rapide Services Auto : votre code est {{code}}. Ne le communiquez à personne.',
  },
  'account.password_reset': {
    label: 'Réinitialisation du mot de passe', category: 'security', variables: ['name', 'url', 'code'],
    email: { subject: 'Réinitialiser votre mot de passe', body: 'Bonjour {{name}},\n\nChoisissez un nouveau mot de passe avec ce lien (valable 1 heure) :\n\n{{url}}\n\nSi vous n’avez rien demandé, ignorez ce message.' },
    sms: 'Rapide Services Auto : code de réinitialisation {{code}}. Ne le communiquez à personne.',
  },
  'account.security_alert': {
    label: 'Alerte de sécurité', category: 'security', variables: ['name', 'detail'],
    email: { subject: 'Alerte de sécurité sur votre compte', body: 'Bonjour {{name}},\n\n{{detail}}\n\nSi ce n’est pas vous, changez votre mot de passe immédiatement.' },
  },
  'staff.invited': {
    label: 'Invitation du personnel', category: 'security', variables: ['name', 'url'],
    email: { subject: 'Votre accès au back-office', body: 'Bonjour {{name}},\n\nUn accès au back-office a été créé pour vous. Choisissez votre mot de passe (lien valable 1 heure) :\n\n{{url}}' },
  },
  'order.placed': {
    label: 'Confirmation de commande', category: 'transactional', variables: ['name', 'number', 'total', 'url'],
    email: { subject: 'Commande {{number}} enregistrée', body: 'Bonjour {{name}},\n\nNous avons bien reçu votre commande {{number}} d’un montant de {{total}}.\n\nSuivre ma commande :\n\n{{url}}' },
    sms: 'Rapide Services Auto : commande {{number}} enregistrée ({{total}}). Suivi : {{url}}',
  },
  'order.staff_alert': {
    label: 'Alerte équipe : nouvelle commande', category: 'transactional', variables: ['number', 'total', 'name', 'mode', 'url'],
    email: { subject: 'Nouvelle commande {{number}} ({{total}})', body: 'Nouvelle commande {{number}} de {{name}} : {{total}}, {{mode}}.\n\nTraiter la commande : {{url}}' },
  },
  'payment.succeeded': {
    label: 'Paiement réussi', category: 'transactional', variables: ['name', 'number', 'amount', 'url'],
    email: { subject: 'Paiement reçu — {{number}}', body: 'Bonjour {{name}},\n\nVotre paiement de {{amount}} pour {{number}} est confirmé.\n\n{{url}}' },
    sms: 'Rapide Services Auto : paiement de {{amount}} reçu pour {{number}}. Merci !',
  },
  'payment.failed': {
    label: 'Paiement échoué', category: 'transactional', variables: ['name', 'number', 'reason', 'url'],
    email: { subject: 'Paiement non abouti — {{number}}', body: 'Bonjour {{name}},\n\nLe paiement de {{number}} n’a pas abouti : {{reason}}\nRien n’est perdu, vous pouvez relancer le paiement :\n\n{{url}}' },
    sms: 'Rapide Services Auto : paiement non abouti pour {{number}}. Relancer : {{url}}',
  },
  'payment.refunded': {
    label: 'Remboursement effectué', category: 'transactional', variables: ['name', 'number', 'amount'],
    email: { subject: 'Remboursement — {{number}}', body: 'Bonjour {{name}},\n\nUn remboursement de {{amount}} a été effectué pour {{number}}.' },
    sms: 'Rapide Services Auto : remboursement de {{amount}} effectué pour {{number}}.',
  },
  'order.preparing': {
    label: 'Commande en préparation', category: 'transactional', variables: ['name', 'number', 'url'],
    email: { subject: 'Commande {{number}} en préparation', body: 'Bonjour {{name}},\n\nVotre commande {{number}} est en cours de préparation.\n\n{{url}}' },
  },
  'order.ready': {
    label: 'Commande prête au retrait', category: 'transactional', variables: ['name', 'number', 'code', 'url'],
    email: { subject: 'Commande {{number}} prête au retrait', body: 'Bonjour {{name}},\n\nVotre commande {{number}} vous attend au garage.\nCode de retrait : {{code}}\n\n{{url}}' },
    sms: 'Rapide Services Auto : commande {{number}} prête. Code de retrait : {{code}}',
  },
  'order.shipped': {
    label: 'Commande en livraison', category: 'transactional', variables: ['name', 'number', 'code', 'url'],
    email: { subject: 'Commande {{number}} en livraison', body: 'Bonjour {{name}},\n\nVotre commande {{number}} est en route.\nCode à donner au livreur : {{code}}\n\n{{url}}' },
    sms: 'Rapide Services Auto : commande {{number}} en livraison. Code à donner au livreur : {{code}}',
  },
  'order.completed': {
    label: 'Commande livrée ou retirée', category: 'transactional', variables: ['name', 'number', 'url'],
    email: { subject: 'Commande {{number}} remise', body: 'Bonjour {{name}},\n\nVotre commande {{number}} vous a été remise. Merci de votre confiance.\n\n{{url}}' },
  },
  'return.status': {
    label: 'Suivi d’une demande de retour', category: 'transactional', variables: ['name', 'number', 'order', 'status', 'note', 'url'],
    email: { subject: 'Retour {{number}} : {{status}}', body: 'Bonjour {{name}},\n\nVotre demande de retour {{number}} (commande {{order}}) : {{status}}.\n{{note}}\n\n{{url}}' },
    sms: 'Rapide Services Auto : retour {{number}} {{status}}. {{note}}',
  },
  'order.cancelled': {
    label: 'Commande annulée', category: 'transactional', variables: ['name', 'number', 'reason'],
    email: { subject: 'Commande {{number}} annulée', body: 'Bonjour {{name}},\n\nVotre commande {{number}} est annulée.\nMotif : {{reason}}' },
    sms: 'Rapide Services Auto : commande {{number}} annulée. {{reason}}',
  },
  'stock.back': {
    label: 'Retour en stock d’un article', category: 'transactional', variables: ['product', 'url'],
    email: { subject: 'De nouveau disponible : {{product}}', body: 'Bonjour,\n\nL’article que vous attendiez est de nouveau disponible : {{product}}.\n\n{{url}}' },
    sms: 'Rapide Services Auto : {{product}} est de nouveau disponible. {{url}}',
  },
  'request.received': {
    label: 'Demande client reçue', category: 'transactional', variables: ['name', 'number'],
    email: { subject: 'Demande {{number}} reçue', body: 'Bonjour {{name}},\n\nNous avons bien reçu votre demande {{number}}. Notre équipe vous répondra.' },
    sms: 'Rapide Services Auto : demande {{number}} bien reçue. Notre équipe vous répondra.',
  },
  'request.answered': {
    label: 'Réponse à une demande', category: 'transactional', variables: ['name', 'number', 'message'],
    email: { subject: 'Réponse à votre demande {{number}}', body: 'Bonjour {{name}},\n\n{{message}}' },
    sms: 'Rapide Services Auto, demande {{number}} : {{message}}',
  },
  'request.staff_alert': {
    label: 'Alerte équipe : nouvelle demande client', category: 'transactional', variables: ['number', 'type', 'name', 'url'],
    email: { subject: 'Nouvelle demande {{number}} : {{type}}', body: 'Nouvelle demande {{number}} ({{type}}) de {{name}}.\n\nTraiter la demande : {{url}}' },
  },
  'appointment.requested': {
    label: 'Demande de rendez-vous reçue', category: 'transactional', variables: ['name', 'number', 'date', 'url'],
    email: { subject: 'Demande de rendez-vous {{number}}', body: 'Bonjour {{name}},\n\nVotre demande pour le {{date}} est reçue. Le garage va la confirmer.\n\n{{url}}' },
  },
  'appointment.staff_alert': {
    label: 'Alerte équipe : demande de rendez-vous', category: 'transactional', variables: ['number', 'name', 'date', 'url'],
    email: { subject: 'Demande de rendez-vous {{number}} — {{date}}', body: 'Nouvelle demande de rendez-vous {{number}} de {{name}} pour le {{date}}.\n\nConfirmer ou proposer un autre horaire : {{url}}' },
  },
  'appointment.confirmed': {
    label: 'Rendez-vous confirmé', category: 'transactional', variables: ['name', 'number', 'date', 'url'],
    email: { subject: 'Rendez-vous confirmé — {{date}}', body: 'Bonjour {{name}},\n\nVotre rendez-vous {{number}} est confirmé pour le {{date}}.\n\n{{url}}' },
    sms: 'Rapide Services Auto : rendez-vous confirmé le {{date}}.',
  },
  'appointment.changed': {
    label: 'Rendez-vous modifié, refusé ou annulé', category: 'transactional', variables: ['name', 'number', 'detail', 'url'],
    email: { subject: 'Votre rendez-vous {{number}}', body: 'Bonjour {{name}},\n\n{{detail}}\n\n{{url}}' },
    sms: 'Rapide Services Auto, rendez-vous {{number}} : {{detail}}',
  },
  'appointment.reminder': {
    label: 'Rappel de rendez-vous', category: 'transactional', variables: ['name', 'number', 'date'],
    email: { subject: 'Rappel : rendez-vous le {{date}}', body: 'Bonjour {{name}},\n\nNous vous attendons au garage le {{date}} (rendez-vous {{number}}).' },
    sms: 'Rapide Services Auto : rappel, rendez-vous au garage le {{date}}.',
  },
  'quote.sent': {
    label: 'Devis disponible', category: 'transactional', variables: ['name', 'number', 'total', 'validUntil', 'url'],
    email: { subject: 'Votre devis {{number}}', body: 'Bonjour {{name}},\n\nVotre devis {{number}} de {{total}} est disponible. Il est valable jusqu’au {{validUntil}}.\n\n{{url}}' },
    sms: 'Rapide Services Auto : devis {{number}} ({{total}}) disponible. {{url}}',
  },
  'quote.decided': {
    label: 'Devis accepté ou refusé', category: 'transactional', variables: ['name', 'number', 'decision'],
    email: { subject: 'Devis {{number}} {{decision}}', body: 'Bonjour {{name}},\n\nVotre réponse est enregistrée : devis {{number}} {{decision}}.' },
  },
  'quote.staff_alert': {
    label: 'Alerte équipe : réponse à un devis', category: 'transactional', variables: ['number', 'name', 'decision', 'url'],
    email: { subject: 'Devis {{number}} {{decision}} par {{name}}', body: 'Le devis {{number}} a été {{decision}} en ligne par {{name}}.\n\nVoir le devis : {{url}}' },
  },
  'intervention.status': {
    label: 'Avancement de l’intervention', category: 'transactional', variables: ['name', 'number', 'vehicle', 'status', 'url'],
    email: { subject: '{{vehicle}} : {{status}}', body: 'Bonjour {{name}},\n\nIntervention {{number}} sur votre {{vehicle}} : {{status}}.\n\n{{url}}' },
  },
  'intervention.ready': {
    label: 'Véhicule prêt', category: 'transactional', variables: ['name', 'number', 'vehicle', 'url'],
    email: { subject: 'Votre {{vehicle}} est prêt', body: 'Bonjour {{name}},\n\nVotre {{vehicle}} est prêt. Vous pouvez venir le récupérer au garage.\n\n{{url}}' },
    sms: 'Rapide Services Auto : votre {{vehicle}} est prêt, vous pouvez venir le récupérer.',
  },
  'invoice.issued': {
    label: 'Facture disponible', category: 'transactional', variables: ['name', 'number', 'total', 'url'],
    email: { subject: 'Facture {{number}}', body: 'Bonjour {{name}},\n\nVotre facture {{number}} de {{total}} est disponible.\n\n{{url}}' },
  },
  'invoice.payment_reminder': {
    label: 'Relance de paiement', category: 'transactional', variables: ['name', 'number', 'due', 'dueDate', 'url'],
    email: {
      subject: 'Facture {{number}} : reste {{due}} à régler',
      body: 'Bonjour {{name}},\n\nSauf erreur de notre part, il reste {{due}} à régler sur votre facture {{number}} (échéance : {{dueDate}}).\n\nVous pouvez payer par Mobile Money depuis ce lien, ou au garage :\n\n{{url}}\n\nSi vous avez déjà réglé, merci de ne pas tenir compte de ce message.',
    },
    sms: 'Rapide Services Auto : il reste {{due}} à régler sur la facture {{number}} (échéance : {{dueDate}}). Payer : {{url}}',
  },
  'marketing.cart_abandoned': {
    label: 'Relance de panier abandonné', category: 'marketing', variables: ['name', 'url', 'unsubscribeUrl'],
    email: { subject: 'Votre panier vous attend', body: 'Bonjour {{name}},\n\nVous avez laissé des articles dans votre panier :\n\n{{url}}\n\nNe plus recevoir ces messages : {{unsubscribeUrl}}' },
  },
  'marketing.maintenance_due': {
    label: 'Rappel d’entretien', category: 'marketing', variables: ['name', 'vehicle', 'task', 'url', 'unsubscribeUrl'],
    email: { subject: 'Entretien à prévoir : {{task}}', body: 'Bonjour {{name}},\n\nPour votre {{vehicle}}, pensez à : {{task}}.\n\n{{url}}\n\nNe plus recevoir ces messages : {{unsubscribeUrl}}' },
    sms: 'Rapide Services Auto : {{vehicle}}, entretien à prévoir ({{task}}). {{url}}',
  },
  'marketing.newsletter': {
    label: 'Newsletter', category: 'marketing', variables: ['subject', 'message', 'unsubscribeUrl'],
    email: { subject: '{{subject}}', body: '{{message}}\n\nNe plus recevoir ces messages : {{unsubscribeUrl}}' },
  },
});

export type EventCode = keyof typeof EVENTS;
export const isEventCode = (code: string): code is EventCode => Object.hasOwn(EVENTS, code);
