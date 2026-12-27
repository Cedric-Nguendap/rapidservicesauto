import 'server-only';
import { and, asc, eq, ilike, isNull, or, sql } from 'drizzle-orm';
import { products, productVariants } from '@/modules/catalog/infra/schema';
import { createWebCustomer, getBillingIdentity } from '@/modules/customers';
import type { ManualMethod } from '@/modules/payments';
import { priceLines } from '@/modules/pricing';
import { variantOffers } from '@/modules/pricing/infra/schema';
import { getDb, type Executor } from '@/platform/db/client';
import { AppError } from '@/platform/errors';
import { requirePermission, type Actor } from '@/platform/rbac';
import { formatAmount, insertOrder } from './checkout';
import { complete, lockOrder, markPaid, recordOrderPayment, transition } from './orders';

const likeTerm = (q: string) => `%${q.replace(/[%_\\]/g, '\\$&')}%`;

/** Articles vendables pour la saisie d'une commande au comptoir : prix et disponibilité de la vue des offres. */
export async function searchSellableVariants(actor: Actor, q: string) {
  requirePermission(actor, 'orders.manage');
  const term = q.trim();
  if (term.length < 2) return [];
  return getDb()
    .select({
      variantId: productVariants.id, name: products.name, label: productVariants.label, sku: productVariants.sku,
      price: variantOffers.finalPrice, available: variantOffers.available, availability: productVariants.availability,
    })
    .from(productVariants)
    .innerJoin(products, eq(products.id, productVariants.productId))
    .innerJoin(variantOffers, eq(variantOffers.variantId, productVariants.id))
    .where(and(
      isNull(productVariants.archivedAt), eq(products.status, 'published'),
      or(ilike(products.name, likeTerm(term)), ilike(productVariants.sku, likeTerm(term)), eq(productVariants.barcode, term),
        term.replace(/[^a-z0-9]/gi, '').length >= 3 ? sql`exists (select 1 from product_oem_references o where o.product_id = ${products.id} and o.normalized like ${likeTerm(term.toUpperCase().replace(/[^A-Z0-9]/g, ''))})` : undefined),
    ))
    .orderBy(asc(products.name))
    .limit(12);
}

export interface BackofficeOrderInput {
  customerId: string | null;
  contactName: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  lines: { variantId: string; quantity: number }[];
  /** `on_account` : vente à crédit (client autorisé), facturée à la remise. */
  paymentMethod: 'cash_counter' | 'mobile_money_online' | 'on_account';
  /** Encaisser tout de suite (espèces, carte…). */
  collect: ManualMethod | null;
  /** Montant encaissé tout de suite : vide = la totalité ; moins = acompte (pas avec une remise immédiate). */
  collectAmount?: bigint | null;
  /** Vente au comptoir : la marchandise est remise immédiatement (stock sorti, commande terminée). */
  handOver: boolean;
  note: string | null;
  /** Numéro du bon de commande remis par un client professionnel. */
  purchaseOrderNumber?: string | null;
  /**
   * Vente déjà conclue hors ligne : prix unitaires annoncés au client. S'ils diffèrent des prix actuels, la vente est
   * refusée, sauf avec `accept` (décision d'un responsable des paiements).
   */
  /** Vente conclue hors ligne : prix et TVA annoncés au client, repris tels quels. */
  agreed?: { prices: Map<string, bigint>; accept: boolean; vatRateBps?: number | null };
}

/**
 * Commande saisie par le personnel (comptoir ou téléphone), toujours en retrait au garage.
 * Mêmes règles que la boutique : prix relus, stock réservé tout ou rien, numérotation, audit.
 */
export async function placeBackofficeOrder(actor: Actor, input: BackofficeOrderInput, executor: Executor = getDb()): Promise<{ id: string; number: string }> {
  requirePermission(actor, 'orders.manage');
  if (input.collect || input.handOver) requirePermission(actor, 'payments.collect');
  if (!input.lines.length) throw new AppError('VALIDATION_FAILED', 'Ajoutez au moins un article.');
  const credit = input.paymentMethod === 'on_account';
  if (credit && input.collect) throw new AppError('VALIDATION_FAILED', 'Vente à crédit : rien à encaisser maintenant, la facture sera réglée plus tard.');
  if (credit && !input.customerId) throw new AppError('VALIDATION_FAILED', 'Vente à crédit : choisissez le client autorisé.', { fieldErrors: { paymentMethod: 'Client obligatoire' } });
  if (input.handOver && !input.collect && !credit) throw new AppError('VALIDATION_FAILED', 'Une vente remise sur place doit être encaissée.', { fieldErrors: { collect: 'Encaissement obligatoire' } });
  if (input.paymentMethod === 'mobile_money_online' && input.collect) throw new AppError('VALIDATION_FAILED', 'Mobile Money : le client paie avec le lien reçu, rien à encaisser ici.');
  const merged = new Map<string, number>();
  for (const l of input.lines) merged.set(l.variantId, (merged.get(l.variantId) ?? 0) + l.quantity);

  return executor.transaction(async (tx) => {
    const identity = input.customerId ? await getBillingIdentity(tx, input.customerId) : null;
    if (input.customerId && !identity) throw new AppError('NOT_FOUND', 'Client introuvable.');
    const contactName = input.contactName ?? identity?.name ?? null;
    const contactPhone = input.contactPhone ?? identity?.phone ?? null;
    if (!contactName || !contactPhone) {
      throw new AppError('VALIDATION_FAILED', 'Nom et téléphone du client obligatoires.', { fieldErrors: { contactPhone: 'Téléphone obligatoire' } });
    }

    let lines = await priceLines([...merged].map(([variantId, quantity]) => ({ variantId, quantity })), tx);
    const problem = lines.find((l) => l.issue);
    if (lines.length !== merged.size || problem) throw new AppError('CONFLICT', problem ? `${problem.name} : ${problem.issue === 'insufficient' ? `stock insuffisant (${problem.available} disponible(s))` : 'n’est plus en vente'}.` : 'Un article n’est plus en vente.');
    if (input.handOver && lines.some((l) => l.availability !== 'stock')) throw new AppError('CONFLICT', 'Un article sur commande ne peut pas être remis sur place.');

    if (input.agreed) {
      const { prices, accept } = input.agreed;
      const changed = lines.find((l) => prices.get(l.variantId) !== l.unitPrice);
      if (changed && !accept) {
        throw new AppError('CONFLICT', `${changed.name} : vendu ${formatAmount(prices.get(changed.variantId) ?? 0n)}, le prix actuel est ${formatAmount(changed.unitPrice)}.`);
      }
      if (changed) requirePermission(actor, 'payments.manage');
      lines = lines.map((l) => {
        const unitPrice = prices.get(l.variantId) ?? l.unitPrice;
        return { ...l, unitPrice, listPrice: unitPrice > l.listPrice ? unitPrice : l.listPrice, lineTotal: unitPrice * BigInt(l.quantity) };
      });
    }

    const customerId = input.customerId ?? await createWebCustomer(tx, { name: contactName, phone: contactPhone, email: input.contactEmail });
    const subtotal = lines.reduce((s, l) => s + l.lineTotal, 0n);
    const { id, number } = await insertOrder(tx, {
      lines, subtotal, discount: 0n, coupon: null, shipping: 0n, shippingAddress: null, customerId, taxRateBps: input.agreed?.vatRateBps,
      input: { contactName, contactPhone, contactEmail: input.contactEmail ?? identity?.email ?? null, fulfillmentMethod: 'pickup', zoneId: null, paymentMethod: input.paymentMethod, customerNote: input.note },
      purchaseOrderNumber: input.purchaseOrderNumber ?? null,
      source: 'backoffice', by: { userId: actor.userId }, alertTeam: false, notifyCustomer: !input.handOver,
    });

    if (input.collect || (credit && input.handOver)) {
      const order = await lockOrder(tx, id);
      if (input.collect) {
        if (input.collectAmount != null && input.collectAmount < order.grandTotal) {
          if (input.handOver) throw new AppError('VALIDATION_FAILED', 'Articles remis maintenant : encaissez la totalité, ou gardez-les jusqu’au solde.', { fieldErrors: { collectAmount: 'Totalité attendue' } });
          await recordOrderPayment(tx, order, input.collect, input.collectAmount, actor);
        } else {
          await markPaid(tx, order, input.collect, actor);
        }
      }
      if (input.handOver) {
        // Remise immédiate : aucune étape intermédiaire n'est annoncée au client.
        await transition(tx, order, 'preparing', actor, 'Vente au comptoir', { notify: false });
        await transition(tx, order, 'ready_for_pickup', actor, 'Vente au comptoir', { notify: false });
        await complete(tx, order, actor, { notify: false });
      }
    }
    return { id, number };
  });
}
