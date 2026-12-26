import 'server-only';
import { and, eq } from 'drizzle-orm';
import { createWebCustomer, saveAddress } from '@/modules/customers';
import { quoteZone, quoteZones } from '@/modules/fulfillment';
import { defaultLocationId, reserveStock } from '@/modules/inventory';
import { notify } from '@/modules/notifications';
import { evaluateCoupon, priceLines, redeemCoupon, type PricedLine } from '@/modules/pricing';
import { recordAudit } from '@/platform/audit';
import { raiseAlert } from '@/platform/alerts';
import { getIntegration } from '@/platform/integrations';
import { getEnv } from '@/platform/config/env';
import { getDb, type Transaction } from '@/platform/db/client';
import { AppError } from '@/platform/errors';
import { logger } from '@/platform/logger';
import { format, money } from '@/platform/money';
import { deriveToken } from '@/platform/security/derive';
import { nextNumber } from '@/platform/sequences';
import { vatOn } from '@/platform/money/tax';
import { getSetting, getVatRateBps } from '@/platform/settings';
import { allowedPaymentMethods, type FulfillmentMethod, type OrderPaymentMethod } from '../domain/order-status';
import { carts, deliveries, orderItems, orders, orderStatusHistory, type ShippingAddress } from '../infra/schema';
import { getCart, getCartItems, type CartOwner } from './cart';
import { assertCreditAvailable, creditStatus } from './credit';
import { paymentTerms } from '../domain/credit';
import { invoicesEnabled } from '@/modules/billing';

/** Mobile Money : PawaPay configuré dans le back-office, ou passerelle simulée hors production. */
export const onlinePaymentAvailable = async () => (await getIntegration('payment')).driver !== 'off';

export const orderAccessToken = (orderId: string) => deriveToken('order', orderId);
export const orderUrl = (number: string, orderId: string) => `${getEnv().APP_URL}/commande/${number}?t=${orderAccessToken(orderId)}`;
export const paymentUrl = (number: string, orderId: string) => `${getEnv().APP_URL}/commande/${number}/paiement?t=${orderAccessToken(orderId)}`;
export const formatAmount = (value: bigint) => format(money(value));

const weightOf = (lines: { weightG: number | null; quantity: number }[]) => lines.reduce((w, l) => w + (l.weightG ?? 0) * l.quantity, 0);

/** Tout ce que la page de commande doit afficher : panier recalculé, modes de réception, zones et frais. */
export async function getCheckoutContext(owner: CartOwner) {
  const [cart, guestEnabled, pickupEnabled, deliveryEnabled, methods, offlineHours] = await Promise.all([
    getCart(owner), getSetting('checkout.guest_enabled'), getSetting('fulfillment.pickup_enabled'), getSetting('fulfillment.delivery_enabled'),
    getSetting('payment.methods'), getSetting('stock.offline_payment_reservation_hours'),
  ]);
  const enabled = methods ?? { mobileMoneyOnline: false, cashAtCounter: false, cashOnDelivery: false };
  const online = await onlinePaymentAvailable();
  const freeShipping = !!cart.coupon?.ok && cart.coupon.freeShipping;
  const zones = deliveryEnabled ? await quoteZones({ amount: cart.total, weightG: weightOf(cart.lines) }) : [];
  const canDeliver = !!deliveryEnabled && zones.some((z) => z.quote);
  const modes = {
    pickup: pickupEnabled ? allowedPaymentMethods('pickup', enabled, online) : [],
    delivery: canDeliver ? allowedPaymentMethods('delivery', enabled, online) : [],
  };
  // Client autorisé au paiement différé : « sur compte » s'ajoute aux moyens proposés (le plafond est revérifié à la validation).
  const credit = owner.customerId ? await creditStatus(owner.customerId) : null;
  const creditOpen = !!credit?.terms.allowed && (await invoicesEnabled());
  if (creditOpen) {
    if (pickupEnabled) modes.pickup.push('on_account');
    if (canDeliver) modes.delivery.push('on_account');
  }
  return {
    cart, guestEnabled: !!guestEnabled, modes, offlineHours,
    credit: creditOpen && credit ? { exposure: credit.exposure, available: credit.available, termsDays: paymentTerms(credit.terms) } : null,
    zones: zones.map((z) => ({ id: z.id, name: z.name, description: z.description, areas: z.areas, fee: z.quote ? (freeShipping ? 0n : z.quote.fee) : null, freeAbove: z.quote?.freeAbove ?? null })),
  };
}

/** Données d'une commande déjà tarifée, communes à la boutique et au back-office. */
export interface OrderDraft {
  lines: PricedLine[];
  subtotal: bigint;
  discount: bigint;
  coupon: { id: string; code: string } | null;
  shipping: bigint;
  shippingAddress: ShippingAddress | null;
  customerId: string;
  input: Pick<CheckoutInput, 'contactName' | 'contactPhone' | 'contactEmail' | 'fulfillmentMethod' | 'zoneId' | 'paymentMethod' | 'customerNote'>;
  /** Numéro du bon de commande remis par un client professionnel. */
  purchaseOrderNumber?: string | null;
  source: 'web' | 'backoffice';
  by: { userId: string | null };
  /** Prévenir l'équipe par e-mail (commande passée par un client). */
  alertTeam: boolean;
  /** Confirmation au client (faux pour une vente remise sur place). */
  notifyCustomer?: boolean;
  /** TVA déjà annoncée au client (vente hors ligne). Absente : taux en vigueur. */
  taxRateBps?: number | null;
}

/**
 * Enregistre la commande dans la transaction appelante : numéro, lignes figées, stock réservé tout ou rien,
 * code promo consommé, livraison, historique, audit et notifications.
 */
export async function insertOrder(tx: Transaction, draft: OrderDraft): Promise<{ id: string; number: string; customerId: string }> {
  const { lines, subtotal, discount, coupon, shipping, shippingAddress, customerId, input, source, by, alertTeam, notifyCustomer = true } = draft;

  // Prix hors taxes : la TVA du moment s'ajoute à la base (articles - remise + livraison) et le taux est figé.
  const taxRateBps = draft.taxRateBps === undefined ? await getVatRateBps(tx) : draft.taxRateBps || null;
  const tax = vatOn(subtotal - discount + shipping, taxRateBps);
  const grandTotal = subtotal - discount + shipping + tax;
  const hours = await getSetting('stock.offline_payment_reservation_hours', tx);
  const minutes = await getSetting('stock.online_payment_reservation_minutes', tx);
  const online = input.paymentMethod === 'mobile_money_online';
  const credit = input.paymentMethod === 'on_account';
  if (credit) await assertCreditAvailable(tx, customerId, grandTotal);
  // Vente à crédit : rien à attendre, la réservation n'expire pas.
  const holdMs = credit ? null : online ? (minutes ? minutes * 60_000 : null) : (hours ? hours * 3_600_000 : null);
  const number = await nextNumber(tx, 'CMD');
  const status = online ? 'pending_payment' as const : 'confirmed' as const;

  const [order] = await tx.insert(orders).values({
    number, customerId, status, contactName: input.contactName, contactPhone: input.contactPhone, contactEmail: input.contactEmail,
    fulfillmentMethod: input.fulfillmentMethod, pickupLocationId: input.fulfillmentMethod === 'pickup' ? await defaultLocationId(tx) : null,
    shippingAddress, deliveryZoneId: input.fulfillmentMethod === 'delivery' ? input.zoneId : null, paymentMethod: input.paymentMethod,
    subtotal, discountTotal: discount, shippingTotal: shipping, grandTotal, taxIncluded: tax, taxRateBps, pricesIncludeTax: false,
    couponId: coupon?.id ?? null, couponCode: coupon?.code ?? null, customerNote: input.customerNote, purchaseOrderNumber: draft.purchaseOrderNumber ?? null, source,
    reservedUntil: holdMs ? new Date(Date.now() + holdMs) : null, createdBy: by.userId,
  }).returning();

  const inserted = await tx.insert(orderItems).values(lines.map((l) => ({
    orderId: order!.id, variantId: l.variantId, productId: l.productId, productName: l.name, variantLabel: l.label, sku: l.sku, availability: l.availability,
    listPrice: l.listPrice, unitPrice: l.unitPrice, quantity: l.quantity, lineTotal: l.lineTotal,
  }))).returning({ id: orderItems.id, variantId: orderItems.variantId, quantity: orderItems.quantity, availability: orderItems.availability });
  await reserveStock(tx, 'order_item', inserted.filter((i) => i.availability === 'stock').map((i) => ({ variantId: i.variantId, quantity: i.quantity, sourceId: i.id })));

  if (coupon && !(await redeemCoupon(tx, { couponId: coupon.id, orderId: order!.id, customerId, amount: discount }))) {
    throw new AppError('CONFLICT', `Le code ${coupon.code} vient d’atteindre sa limite d’utilisation.`);
  }
  if (input.fulfillmentMethod === 'delivery') await tx.insert(deliveries).values({ orderId: order!.id, zoneId: input.zoneId });
  await tx.insert(orderStatusHistory).values({ orderId: order!.id, toStatus: status, actorType: by.userId ? 'user' : 'guest', changedBy: by.userId });
  await recordAudit(tx, {
    actor: by.userId ? { type: 'user', userId: by.userId } : { type: 'system' }, action: 'order.placed', entityType: 'order', entityId: order!.id,
    after: { number, grandTotal: grandTotal.toString(), fulfillment: input.fulfillmentMethod, payment: input.paymentMethod },
  });
  if (notifyCustomer) await notify(tx, {
    event: 'order.placed', to: { email: input.contactEmail, phone: input.contactPhone, customerId }, dedupeKey: `order:${order!.id}:placed`,
    data: { name: input.contactName, number, total: formatAmount(grandTotal), url: orderUrl(number, order!.id) },
  });
  if (alertTeam) {
    await raiseAlert(tx, {
      kind: 'order', permission: 'orders.manage', url: `/admin/commandes/${order!.id}`,
      title: `Nouvelle commande ${number} · ${formatAmount(grandTotal)}`,
      body: `${input.contactName} · ${input.fulfillmentMethod === 'delivery' ? 'livraison' : 'retrait au garage'}`,
    });
  }
  const team = alertTeam ? await getSetting('contact.email', tx) : null;
  if (team) {
    await notify(tx, {
      event: 'order.staff_alert', to: { email: team }, channels: ['email'], dedupeKey: `order:${order!.id}:staff`,
      data: { number, total: formatAmount(grandTotal), name: input.contactName, mode: input.fulfillmentMethod === 'delivery' ? 'livraison' : 'retrait au garage', url: `${getEnv().APP_URL}/admin/commandes/${order!.id}` },
    });
  }
  return { id: order!.id, number, customerId };
}

export interface CheckoutInput {
  contactName: string;
  contactPhone: string;
  contactEmail: string | null;
  fulfillmentMethod: FulfillmentMethod;
  zoneId: string | null;
  address: Omit<ShippingAddress, 'zoneName'> | null;
  saveAddress: boolean;
  paymentMethod: OrderPaymentMethod;
  customerNote: string | null;
}

/**
 * Valide la commande en une transaction : prix relus en base, stock réservé tout ou rien,
 * code promo consommé, panier clôturé, notification programmée. Rien n'est fait à moitié.
 */
export async function placeOrder(owner: CartOwner, input: CheckoutInput, by: { userId: string | null }): Promise<{ id: string; number: string; token: string }> {
  const context = await getCheckoutContext(owner);
  if (!owner.customerId && !context.guestEnabled) throw new AppError('UNAUTHENTICATED', 'Connectez-vous pour commander.');
  if (!context.modes[input.fulfillmentMethod].includes(input.paymentMethod)) {
    throw new AppError('VALIDATION_FAILED', 'Ce moyen de paiement n’est pas proposé pour ce mode de réception.', { fieldErrors: { paymentMethod: 'Moyen de paiement indisponible' } });
  }
  if (input.fulfillmentMethod === 'delivery') {
    if (!input.zoneId) throw new AppError('VALIDATION_FAILED', 'Choisissez votre zone de livraison.', { fieldErrors: { zoneId: 'Zone obligatoire' } });
    if (!input.address) throw new AppError('VALIDATION_FAILED', 'Indiquez l’adresse de livraison.');
    if (!input.address.district && !input.address.landmark && !input.address.street) {
      throw new AppError('VALIDATION_FAILED', 'Indiquez au moins le quartier, un repère ou la rue pour que le livreur vous trouve.', { fieldErrors: { landmark: 'Quartier, repère ou rue obligatoire' } });
    }
  }

  const result = await getDb().transaction(async (tx) => {
    const { cart, items } = await getCartItems(owner, tx);
    if (!cart || !items.length) throw new AppError('CONFLICT', 'Votre panier est vide.');
    // Réserve le panier : un double envoi du formulaire ne crée jamais deux commandes.
    const [claimed] = await tx.update(carts).set({ status: 'converted' }).where(and(eq(carts.id, cart.id), eq(carts.status, 'active'))).returning({ id: carts.id });
    if (!claimed) throw new AppError('CONFLICT', 'Cette commande a déjà été validée.');

    const lines = await priceLines(items, tx);
    if (lines.length !== items.length || lines.some((l) => l.issue)) {
      throw new AppError('CONFLICT', 'Votre panier a changé (prix ou disponibilité). Vérifiez-le avant de valider.');
    }
    const subtotal = lines.reduce((s, l) => s + l.lineTotal, 0n);

    let discount = 0n;
    let coupon: { id: string; code: string } | null = null;
    let freeShipping = false;
    if (cart.couponCode) {
      const evaluation = await evaluateCoupon(cart.couponCode, {
        customerId: owner.customerId, subtotal, eligibleSubtotal: lines.filter((l) => !l.promoted).reduce((s, l) => s + l.lineTotal, 0n),
      }, tx);
      if (!evaluation.ok) throw new AppError('CONFLICT', `Code ${cart.couponCode} : ${evaluation.message}`);
      discount = evaluation.discount;
      freeShipping = evaluation.freeShipping;
      coupon = { id: evaluation.couponId!, code: evaluation.code! };
    }

    let shipping = 0n;
    let shippingAddress: ShippingAddress | null = null;
    if (input.fulfillmentMethod === 'delivery') {
      const zone = await quoteZone(tx, input.zoneId!, { amount: subtotal - discount, weightG: weightOf(lines) });
      if (!zone?.quote) throw new AppError('VALIDATION_FAILED', 'Cette zone ne livre pas cette commande. Choisissez le retrait au garage ou une autre zone.', { fieldErrors: { zoneId: 'Zone non desservie' } });
      shipping = freeShipping ? 0n : zone.quote.fee;
      shippingAddress = { ...input.address!, zoneName: zone.name };
    }

    const customerId = owner.customerId ?? await createWebCustomer(tx, { name: input.contactName, phone: input.contactPhone, email: input.contactEmail });
    return insertOrder(tx, { lines, subtotal, discount, coupon, shipping, shippingAddress, customerId, input, source: 'web', by, alertTeam: true });
  });

  if (input.saveAddress && owner.customerId && input.address) {
    // Confort pour la prochaine commande : un échec ici ne remet pas en cause la commande.
    await saveAddress(owner.customerId, null, { ...input.address, label: null, isDefault: false, deliveryZoneId: input.zoneId })
      .catch((error: unknown) => logger.warn('Adresse non enregistrée après commande', { error: (error as Error).message }));
  }
  return { id: result.id, number: result.number, token: orderAccessToken(result.id) };
}
