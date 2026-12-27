/** Cycle de vie d'une commande (architecture §4.3) : fonctions pures. */

export const ORDER_STATUSES = ['pending_payment', 'confirmed', 'preparing', 'ready_for_pickup', 'shipped', 'completed', 'cancelled'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/**
 * Le paiement suit son propre axe : une commande payée à la caisse peut être préparée avant
 * d'être réglée, une commande payée en ligne est confirmée par le paiement.
 */
export const ORDER_PAYMENT_STATUSES = ['unpaid', 'pending', 'paid', 'partially_refunded', 'refunded'] as const;
export type OrderPaymentStatus = (typeof ORDER_PAYMENT_STATUSES)[number];

export const FULFILLMENT_METHODS = ['pickup', 'delivery'] as const;
export type FulfillmentMethod = (typeof FULFILLMENT_METHODS)[number];

/** `on_account` : vente à crédit (client autorisé), facturée à la remise et réglée plus tard. */
export const ORDER_PAYMENT_METHODS = ['mobile_money_online', 'cash_counter', 'cash_on_delivery', 'on_account'] as const;
export type OrderPaymentMethod = (typeof ORDER_PAYMENT_METHODS)[number];

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  pending_payment: 'En attente de paiement', confirmed: 'Confirmée', preparing: 'En préparation', ready_for_pickup: 'Prête au retrait',
  shipped: 'En livraison', completed: 'Terminée', cancelled: 'Annulée',
};
export const ORDER_STATUS_TONES: Record<OrderStatus, 'neutral' | 'info' | 'success' | 'warning' | 'danger'> = {
  pending_payment: 'warning', confirmed: 'info', preparing: 'info', ready_for_pickup: 'success', shipped: 'info', completed: 'success', cancelled: 'neutral',
};
export const PAYMENT_STATUS_LABELS: Record<OrderPaymentStatus, string> = {
  unpaid: 'Non payée', pending: 'Paiement en cours', paid: 'Payée', partially_refunded: 'Remboursée en partie', refunded: 'Remboursée',
};
export const PAYMENT_STATUS_TONES: Record<OrderPaymentStatus, 'neutral' | 'info' | 'success' | 'warning' | 'danger'> = {
  unpaid: 'warning', pending: 'info', paid: 'success', partially_refunded: 'neutral', refunded: 'neutral',
};
type PaymentView = { paymentStatus: OrderPaymentStatus; amountPaid: bigint };
/** Statut de paiement affiché : « Acompte versé » quand une partie seulement est réglée. */
export const paymentLabel = (o: PaymentView) => (o.paymentStatus === 'unpaid' && o.amountPaid > 0n ? 'Acompte versé' : PAYMENT_STATUS_LABELS[o.paymentStatus]);
export const paymentTone = (o: PaymentView) => (o.paymentStatus === 'unpaid' && o.amountPaid > 0n ? 'info' as const : PAYMENT_STATUS_TONES[o.paymentStatus]);

export const PAYMENT_METHOD_LABELS: Record<string, string> = {
  mobile_money_online: 'Mobile Money', cash_counter: 'Paiement au garage', cash_on_delivery: 'Paiement à la livraison',
  card_terminal: 'Carte bancaire (TPE)', bank_transfer: 'Virement', other: 'Autre', on_account: 'Sur compte (paiement différé)',
};
export const FULFILLMENT_LABELS: Record<FulfillmentMethod, string> = { pickup: 'Retrait au garage', delivery: 'Livraison' };

const NEXT: Record<OrderStatus, readonly OrderStatus[]> = {
  pending_payment: ['confirmed', 'cancelled'],
  confirmed: ['preparing', 'cancelled'],
  preparing: ['ready_for_pickup', 'shipped', 'cancelled'],
  ready_for_pickup: ['completed', 'cancelled'],
  // Livraison échouée : la commande revient en préparation.
  shipped: ['completed', 'preparing'],
  completed: [],
  cancelled: [],
};

export interface TransitionContext { method: FulfillmentMethod; paymentStatus: OrderPaymentStatus; paymentMethod?: OrderPaymentMethod }

/** Message d'erreur si la transition est interdite, sinon null. */
export function transitionError(from: OrderStatus, to: OrderStatus, ctx: TransitionContext): string | null {
  if (!NEXT[from].includes(to)) return `Passage impossible de « ${ORDER_STATUS_LABELS[from]} » à « ${ORDER_STATUS_LABELS[to]} ».`;
  if (to === 'ready_for_pickup' && ctx.method !== 'pickup') return 'Cette commande est à livrer, pas à retirer au garage.';
  if (to === 'shipped' && ctx.method !== 'delivery') return 'Cette commande est à retirer au garage.';
  // Vente à crédit : remise sans paiement, la facture émise à la remise suit le règlement.
  if (to === 'completed' && ctx.paymentStatus !== 'paid' && ctx.paymentMethod !== 'on_account') return 'La commande doit être payée avant d’être remise au client.';
  if (to === 'cancelled' && ctx.paymentStatus !== 'unpaid' && ctx.paymentStatus !== 'refunded') {
    return 'Commande payée ou paiement en cours : remboursez-la entièrement avant de l’annuler.';
  }
  return null;
}

export const nextStatuses = (from: OrderStatus): readonly OrderStatus[] => NEXT[from];

/** Le client peut annuler lui-même tant que rien n'est préparé ni payé. */
export const customerCanCancel = (status: OrderStatus, paymentStatus: OrderPaymentStatus) =>
  (status === 'pending_payment' || status === 'confirmed') && paymentStatus === 'unpaid';

/** Étapes affichées au client, selon le mode de réception. */
export function orderSteps(method: FulfillmentMethod): { status: OrderStatus; label: string }[] {
  return [
    { status: 'confirmed', label: 'Confirmée' },
    { status: 'preparing', label: 'En préparation' },
    method === 'pickup' ? { status: 'ready_for_pickup', label: 'Prête au retrait' } : { status: 'shipped', label: 'En livraison' },
    { status: 'completed', label: method === 'pickup' ? 'Retirée' : 'Livrée' },
  ];
}

/** Moyens de paiement proposés selon le mode de réception et les paramètres. */
export function allowedPaymentMethods(
  method: FulfillmentMethod,
  enabled: { mobileMoneyOnline: boolean; cashAtCounter: boolean; cashOnDelivery: boolean },
  onlineAvailable: boolean,
): OrderPaymentMethod[] {
  const list: OrderPaymentMethod[] = [];
  if (enabled.mobileMoneyOnline && onlineAvailable) list.push('mobile_money_online');
  if (method === 'pickup' && enabled.cashAtCounter) list.push('cash_counter');
  if (method === 'delivery' && enabled.cashOnDelivery) list.push('cash_on_delivery');
  return list;
}

export const DELIVERY_STATUSES = ['pending', 'assigned', 'in_transit', 'delivered', 'failed'] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];
export const DELIVERY_STATUS_LABELS: Record<DeliveryStatus, string> = {
  pending: 'À affecter', assigned: 'Affectée', in_transit: 'En route', delivered: 'Livrée', failed: 'Échec',
};
export const DELIVERY_STATUS_TONES: Record<DeliveryStatus, 'neutral' | 'info' | 'success' | 'warning' | 'danger'> = {
  pending: 'warning', assigned: 'info', in_transit: 'info', delivered: 'success', failed: 'danger',
};

