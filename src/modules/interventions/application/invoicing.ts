import 'server-only';
import { and, asc, desc, eq, inArray, ne } from 'drizzle-orm';
import { dayOf, interventionInvoice, invoiceBalance, invoiceFollowup, invoiceReceipts, isOverdue, issueInvoice, type DocumentTax } from '@/modules/billing';
import { invoices } from '@/modules/billing/infra/schema';
import { getBillingIdentity, listCustomerVehicles } from '@/modules/customers';
import { customerVehicles } from '@/modules/customers/infra/schema';
import { quoteLines, quoteRevisions } from '@/modules/quotes/infra/schema';
import { getDb, type Executor } from '@/platform/db/client';
import { AppError } from '@/platform/errors';
import { can, requirePermission, type Actor } from '@/platform/rbac';
import { taxedTotal } from '@/platform/money/tax';
import { checkToken } from '@/platform/security/derive';
import { getVatRateBps } from '@/platform/settings';
import { PHASES, type Phase } from '../domain/interventions';
import { checkExtraLine, invoiceTotals, toInvoiceLines, type BillableLine } from '../domain/invoicing';
import { interventionParts, interventions, interventionTasks } from '../infra/schema';
import { interventionUrl, type InterventionAccess } from './access';

type Intervention = typeof interventions.$inferSelect;

/** Étapes où l'on facture : travaux terminés, véhicule prêt, ou restitué sans facture (régularisation). */
export const INVOICEABLE_PHASES: Phase[] = ['done', 'ready', 'released'];

/**
 * Lignes reprises automatiquement : main-d'œuvre, frais et remises du devis accepté, puis pièces posées.
 * Les pièces du devis ne sont pas reprises telles quelles : elles sont devenues des pièces d'intervention,
 * facturées seulement si elles ont été posées (au prix figé à l'ajout).
 */
async function billableLines(executor: Executor, i: Pick<Intervention, 'id' | 'acceptedRevisionId'>): Promise<BillableLine[]> {
  const fromQuote = i.acceptedRevisionId
    ? await executor.select({ lineType: quoteLines.lineType, description: quoteLines.description, quantity: quoteLines.quantity, unitPrice: quoteLines.unitPrice })
      .from(quoteLines).where(and(eq(quoteLines.revisionId, i.acceptedRevisionId), ne(quoteLines.lineType, 'part'))).orderBy(asc(quoteLines.position))
    : [];
  const parts = await executor.select().from(interventionParts)
    .where(and(eq(interventionParts.interventionId, i.id), eq(interventionParts.status, 'consumed'))).orderBy(asc(interventionParts.createdAt));
  return [
    ...fromQuote.map((l) => ({ lineType: l.lineType, description: l.description, sku: null, quantity: l.quantity, unitPrice: l.unitPrice, origin: 'quote' as const })),
    ...parts.filter((p) => p.unitPrice > 0n).map((p) => ({
      lineType: 'part' as const, description: p.description, sku: p.sku, quantity: String(p.quantity), unitPrice: p.unitPrice, origin: 'part' as const,
    })),
  ];
}

/**
 * TVA de la facture d'atelier : taux en vigueur à la facturation, ajouté aux lignes hors taxes.
 * Un devis accepté avant la TVA ajoutée (prix TTC) garde son mode et son taux, comme ses lignes reprises.
 */
async function interventionTax(executor: Executor, i: Pick<Intervention, 'acceptedRevisionId'>): Promise<DocumentTax> {
  if (i.acceptedRevisionId) {
    const [rev] = await executor.select({ rateBps: quoteRevisions.taxRateBps, inclusive: quoteRevisions.pricesIncludeTax })
      .from(quoteRevisions).where(eq(quoteRevisions.id, i.acceptedRevisionId));
    if (rev?.inclusive) return { rateBps: rev.rateBps, pricesIncludeTax: true };
  }
  return { rateBps: await getVatRateBps(executor), pricesIncludeTax: false };
}

/** Aperçu de la facture avant émission (back-office). */
export async function getInvoiceDraft(actor: Actor, id: string) {
  requirePermission(actor, 'invoices.manage');
  const db = getDb();
  const [i] = await db.select().from(interventions).where(eq(interventions.id, id));
  if (!i) return null;
  const lines = toInvoiceLines(await billableLines(db, i));
  const tax = await interventionTax(db, i);
  const totals = invoiceTotals(lines);
  return { lines, totals: { ...totals, ...taxedTotal(totals.grandTotal, tax.rateBps, tax.pricesIncludeTax) }, tax, invoiceable: INVOICEABLE_PHASES.includes(i.phase) };
}

export type ExtraLine = Pick<BillableLine, 'lineType' | 'description' | 'quantity' | 'unitPrice'>;

/**
 * Émet la facture de l'intervention : lignes reprises + lignes saisies au moment de facturer.
 * Une seule facture par intervention ; le client la reçoit avec son lien de suivi.
 */
export async function invoiceIntervention(actor: Actor, id: string, extras: ExtraLine[]): Promise<{ id: string; number: string }> {
  requirePermission(actor, 'invoices.manage');
  const fieldErrors: Record<string, string> = {};
  extras.forEach((l, n) => {
    const problem = checkExtraLine(l);
    if (problem) fieldErrors[`line-${n}`] = problem;
  });
  if (Object.keys(fieldErrors).length) throw new AppError('VALIDATION_FAILED', `Ligne ajoutée : ${Object.values(fieldErrors)[0]}.`, { fieldErrors });

  return getDb().transaction(async (tx) => {
    const [i] = await tx.select().from(interventions).where(eq(interventions.id, id)).for('update');
    if (!i) throw new AppError('NOT_FOUND', 'Intervention introuvable.');
    if (!INVOICEABLE_PHASES.includes(i.phase)) {
      throw new AppError('PRECONDITION_FAILED', `Intervention « ${PHASES[i.phase].toLowerCase()} » : terminez les travaux avant de facturer.`);
    }
    const existing = await interventionInvoice(tx, id);
    if (existing) throw new AppError('CONFLICT', `Cette intervention a déjà la facture ${existing.number}.`);

    const lines = toInvoiceLines([...(await billableLines(tx, i)), ...extras.map((l) => ({ ...l, sku: null, origin: 'extra' as const }))]);
    if (!lines.length) throw new AppError('VALIDATION_FAILED', 'Rien à facturer : ajoutez la main-d’œuvre ou les frais.');
    const totals = invoiceTotals(lines);
    if (totals.grandTotal < 0n) throw new AppError('VALIDATION_FAILED', 'La remise dépasse le montant des travaux.');
    const tax = await interventionTax(tx, i);

    const identity = await getBillingIdentity(tx, i.customerId);
    const email = i.contactEmail ?? identity?.email ?? null;
    const phone = i.contactPhone ?? identity?.phone ?? null;
    return issueInvoice(tx, actor, {
      type: 'service', customerId: i.customerId, interventionId: i.id, reference: i.number, purchaseOrderNumber: i.purchaseOrderNumber,
      billTo: {
        name: identity?.name ?? i.contactName, companyName: identity?.companyName ?? null, taxId: identity?.taxId ?? null,
        tradeRegister: identity?.tradeRegister ?? null, phone, email, address: null,
      },
      lines, subtotal: totals.subtotal, discountTotal: totals.discountTotal, shippingTotal: 0n, grandTotal: taxedTotal(totals.grandTotal, tax.rateBps, tax.pricesIncludeTax).total, tax,
      notifyTo: { email, phone, url: interventionUrl(i) },
    });
  });
}

/** Facture, solde et reçus d'une intervention (fiche back-office et suivi client). */
export async function interventionBilling(interventionId: string) {
  const db = getDb();
  const invoice = await interventionInvoice(db, interventionId);
  if (!invoice) return null;
  const [balance, receipts, followup] = [await invoiceBalance(db, invoice.id), await invoiceReceipts(invoice.id, db), await invoiceFollowup(db, invoice.id)];
  return { ...invoice, ...balance!, receipts, followup, overdue: isOverdue(balance!.due, followup?.dueDate ?? null, dayOf(new Date())) };
}

/** Documents (facture, reçus, avoirs) d'une intervention : client propriétaire ou lien de suivi signé. */
export async function canAccessInterventionDocuments(interventionId: string, access: InterventionAccess): Promise<boolean> {
  if (checkToken('intervention', interventionId, access.token)) return true;
  if (!access.customerId) return false;
  const [row] = await getDb().select({ customerId: interventions.customerId }).from(interventions).where(eq(interventions.id, interventionId));
  return row?.customerId === access.customerId;
}

/* ---------- Historique du véhicule ---------- */

/**
 * Carnet d'entretien d'un véhicule : interventions (hors annulées), kilométrage, travaux réalisés,
 * pièces posées et facture. Construit à la lecture, sans recopier de données.
 * Le client n'y accède que pour ses propres véhicules ; le personnel, avec le droit de voir les clients.
 */
export async function vehicleHistory(vehicleId: string, access: { customerId: string } | { actor: Actor }) {
  if ('actor' in access && !can(access.actor, 'customers.read') && !can(access.actor, 'interventions.manage')) {
    throw new AppError('FORBIDDEN', 'Accès refusé.');
  }
  const db = getDb();
  const [owner] = await db.select({ customerId: customerVehicles.customerId }).from(customerVehicles).where(eq(customerVehicles.id, vehicleId));
  if (!owner || ('customerId' in access && owner.customerId !== access.customerId)) return null;
  const vehicle = (await listCustomerVehicles(owner.customerId)).find((v) => v.id === vehicleId);
  if (!vehicle) return null;

  const rows = await db.select({
    id: interventions.id, number: interventions.number, phase: interventions.phase, checkedInAt: interventions.checkedInAt, releasedAt: interventions.releasedAt,
    mileageIn: interventions.mileageIn, reportedProblem: interventions.reportedProblem, observations: interventions.observations,
    invoiceId: invoices.id, invoiceNumber: invoices.number, invoiceTotal: invoices.grandTotal,
  }).from(interventions).leftJoin(invoices, eq(invoices.interventionId, interventions.id))
    .where(and(eq(interventions.customerVehicleId, vehicleId), ne(interventions.phase, 'cancelled'))).orderBy(desc(interventions.checkedInAt));
  const ids = rows.map((r) => r.id);
  const [tasks, parts] = ids.length
    ? [
      await db.select({ interventionId: interventionTasks.interventionId, description: interventionTasks.description }).from(interventionTasks)
        .where(and(inArray(interventionTasks.interventionId, ids), eq(interventionTasks.status, 'done'))).orderBy(asc(interventionTasks.position)),
      await db.select({ interventionId: interventionParts.interventionId, description: interventionParts.description, quantity: interventionParts.quantity }).from(interventionParts)
        .where(and(inArray(interventionParts.interventionId, ids), eq(interventionParts.status, 'consumed'))).orderBy(asc(interventionParts.createdAt)),
    ]
    : [[], []];
  return {
    vehicle,
    entries: rows.map((r) => ({
      ...r,
      tasks: tasks.filter((t) => t.interventionId === r.id).map((t) => t.description),
      parts: parts.filter((p) => p.interventionId === r.id).map((p) => ({ description: p.description, quantity: p.quantity })),
    })),
  };
}
