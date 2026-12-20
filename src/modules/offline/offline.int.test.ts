import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getCategoryTree, getProductForEdit, saveCategory, saveProduct } from '@/modules/catalog';
import { ensureDefaultRoles, getUserPermissions, inviteStaff } from '@/modules/identity';
import { roles, users } from '@/modules/identity/infra/schema';
import { addTask, assignMechanic, getIntervention, openIntervention } from '@/modules/interventions';
import { adjustStock } from '@/modules/inventory';
import { inventoryItems } from '@/modules/inventory/infra/schema';
import { productVariants } from '@/modules/catalog/infra/schema';
import { orderItems, orders } from '@/modules/sales/infra/schema';
import { getDb } from '@/platform/db/client';
import { uuidv7 } from '@/platform/ids';
import { guestActor, systemActor, toAuditActor, type Actor } from '@/platform/rbac';
import { updateSetting } from '@/platform/settings';
import { siteSettings } from '@/platform/settings/schema';
import { getOfflineSnapshot, listOfflineConflicts, resolveOfflineConflict, syncOperations, type ReceivedOperation } from './index';

const root = systemActor('test');
const STOCK = 5;
let admin: Actor;
let seller: Actor;
let mechanic: Actor;
let variantId: string;
let interventionId: string;

async function staff(name: string, email: string, code: string): Promise<Actor> {
  const [role] = await getDb().select().from(roles).where(eq(roles.code, code));
  const userId = await inviteStaff(root, { name, email, phone: null, jobTitle: null, roleIds: [role!.id] });
  await getDb().update(users).set({ status: 'active' }).where(eq(users.id, userId));
  return { type: 'user', userId, name, isStaff: true, permissions: (await getUserPermissions(userId)).permissions };
}

const operation = (type: string, payload: unknown, performedAt = new Date()): ReceivedOperation => ({ id: uuidv7(), type, payload, performedAt });
const sale = (quantity: number, unitPrice = '8000') => operation('sale', {
  customerId: null, contactName: 'Client hors ligne', contactPhone: '077 55 44 33', lines: [{ variantId, name: 'Filtre', quantity, unitPrice }], method: 'cash_counter', note: null,
});
const onHand = async () => (await getDb().select().from(inventoryItems).where(eq(inventoryItems.variantId, variantId)))[0]!.onHand;

beforeAll(async () => {
  await ensureDefaultRoles();
  admin = await staff('Admin hors ligne', 'admin-hl@exemple.test', 'admin');
  seller = await staff('Vendeur hors ligne', 'vendeur-hl@exemple.test', 'sales_manager');
  mechanic = await staff('Mécanicien hors ligne', 'meca-hl@exemple.test', 'mechanic');
  await saveCategory(root, { id: null, parentId: null, name: 'Hors ligne', icon: null, description: null, position: 0, isActive: true });
  const categoryId = (await getCategoryTree()).find((c) => c.name === 'Hors ligne')!.id;
  const productId = await saveProduct(root, {
    id: null, name: 'Filtre hors ligne', shortDescription: null, description: null, categoryId, brandId: null, condition: 'new', axle: null, isUniversal: true, warranty: null, specs: [],
    status: 'published', isFeatured: false, newUntil: null, oemNumbers: ['90915-HL001'], compatibilities: [], relations: [],
    variants: [{ id: null, sku: 'HL-FILTRE', barcode: null, label: null, price: 8_000n, salePrice: null, saleStartsAt: null, saleEndsAt: null, availability: 'stock', leadTimeDays: null, lowStockThreshold: null, weightG: null }],
  });
  variantId = (await getProductForEdit(root, productId))!.variants[0]!.id;
  await adjustStock(root, { variantId, quantity: STOCK, type: 'initial', reason: 'test', unitCost: null, requestId: uuidv7() });
  await updateSetting('payment.methods', { mobileMoneyOnline: true, cashAtCounter: true, cashOnDelivery: false }, toAuditActor(root));
  ({ id: interventionId } = await openIntervention(root, {
    customerId: null, contactName: 'Client atelier HL', contactPhone: '+24177112233', contactEmail: null, customerVehicleId: null, vehicleText: 'Toyota Hilux',
    appointmentId: null, quoteId: null, reportedProblem: 'Bruit au freinage', mileageIn: null, estimatedCompletionAt: null,
  }));
  await addTask(root, interventionId, 'Contrôler les plaquettes');
});

afterAll(async () => {
  await getDb().delete(siteSettings).where(eq(siteSettings.key, 'payment.methods'));
});

describe('travail hors ligne', () => {
  it('copie sur l’appareil uniquement ce que le rôle permet de voir', async () => {
    const full = await getOfflineSnapshot(admin);
    expect(full.products.find((p) => p.id === variantId)).toMatchObject({ sku: 'HL-FILTRE', price: '8000', available: STOCK, inStock: true, oem: '90915HL001' });
    expect(full.interventions.find((i) => i.id === interventionId)?.tasks).toHaveLength(1);
    expect(full.allowed).toEqual({ sale: true, stock: true, workshop: true });

    const workshop = await getOfflineSnapshot(mechanic);
    expect(workshop.customers).toEqual([]);
    expect(workshop.interventions).toEqual([]); // Aucune ne lui est affectée.
    expect(workshop.allowed.sale).toBe(false);
    await expect(getOfflineSnapshot(guestActor)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('applique une vente une seule fois, même envoyée deux fois en même temps', async () => {
    const op = sale(2);
    const [first, second] = await Promise.all([syncOperations(seller, [op]), syncOperations(seller, [op])]);
    expect(first[0]).toMatchObject({ status: 'applied' });
    expect(second[0]).toEqual(first[0]);
    expect(await onHand()).toBe(STOCK - 2);
    const [order] = await getDb().select().from(orders).where(eq(orders.number, first[0]!.reference!));
    expect(order).toMatchObject({ status: 'completed', paymentStatus: 'paid', amountPaid: 16_000n, contactPhone: '+24177554433' });
    expect(order!.customerNote).toContain('Hors ligne HL-');
  });

  it('garde une vente refusée (stock vendu sur un autre poste), puis l’applique après correction du stock', async () => {
    const op = sale(STOCK);
    expect((await syncOperations(seller, [op]))[0]).toMatchObject({ status: 'conflict', message: expect.stringContaining('stock insuffisant') });
    expect(await onHand()).toBe(STOCK - 2);
    expect((await listOfflineConflicts(admin)).map((c) => c.id)).toContain(op.id);
    expect(await listOfflineConflicts(mechanic)).toEqual([]);

    await expect(resolveOfflineConflict(admin, op.id, { kind: 'retry' })).rejects.toMatchObject({ code: 'CONFLICT' });
    await adjustStock(root, { variantId, quantity: 2, type: 'adjustment', reason: 'Écart constaté', unitCost: null, requestId: uuidv7() });
    expect(await resolveOfflineConflict(admin, op.id, { kind: 'retry' })).toMatchObject({ status: 'applied' });
    expect(await onHand()).toBe(0);
    await expect(resolveOfflineConflict(admin, op.id, { kind: 'retry' })).rejects.toMatchObject({ code: 'CONFLICT' });
    // L'appareil qui renvoie la vente apprend qu'elle a été traitée entre-temps.
    expect((await syncOperations(seller, [op]))[0]).toMatchObject({ status: 'applied' });
  });

  it('signale un prix différent : seul un responsable des paiements peut accepter la somme encaissée', async () => {
    await adjustStock(root, { variantId, quantity: 3, type: 'adjustment', reason: 'Réassort', unitCost: null, requestId: uuidv7() });
    await getDb().update(productVariants).set({ price: 9_000n }).where(eq(productVariants.id, variantId));
    const op = sale(1);
    expect((await syncOperations(seller, [op]))[0]).toMatchObject({ status: 'conflict', message: expect.stringContaining('prix actuel') });
    await expect(resolveOfflineConflict(seller, op.id, { kind: 'accept_prices' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(resolveOfflineConflict(seller, op.id, { kind: 'dismiss', reason: 'test' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const { reference } = await resolveOfflineConflict(admin, op.id, { kind: 'accept_prices' });
    const [line] = await getDb().select({ unitPrice: orderItems.unitPrice, paid: orders.amountPaid }).from(orderItems).innerJoin(orders, eq(orders.id, orderItems.orderId)).where(eq(orders.number, reference!));
    expect(line).toEqual({ unitPrice: 8_000n, paid: 8_000n });
  });

  it('applique les saisies d’atelier dans l’ordre et respecte les affectations', async () => {
    const number = (await getIntervention(root, interventionId))!.number;
    const taskId = (await getIntervention(root, interventionId))!.tasks[0]!.id;
    const note = () => operation('intervention.note', { interventionId, number, body: 'Disques voilés' });
    expect((await syncOperations(mechanic, [note()]))[0]).toMatchObject({ status: 'conflict' });

    await assignMechanic(root, interventionId, mechanic.userId!, 'lead');
    const at = (minutes: number) => new Date(Date.now() - minutes * 60_000);
    const results = await syncOperations(mechanic, [
      operation('intervention.phase', { interventionId, number, to: 'in_progress' }, at(1)),
      operation('intervention.phase', { interventionId, number, to: 'diagnosis' }, at(3)),
      operation('intervention.task', { interventionId, number, taskId, description: 'Contrôler les plaquettes', status: 'done' }, at(2)),
      note(),
    ]);
    expect(results.map((r) => r.status)).toEqual(['applied', 'applied', 'applied', 'applied']);
    const sheet = (await getIntervention(root, interventionId))!;
    expect(sheet.phase).toBe('in_progress');
    expect(sheet.tasks[0]!.status).toBe('done');
  });

  it('refuse sans bloquer une saisie illisible, un article supprimé ou l’opération d’un autre compte', async () => {
    const other = operation('stock', { variantId, name: 'Filtre', quantity: 1, reason: 'Retour rayon' });
    const results = await syncOperations(admin, [
      operation('inconnu', {}, new Date(0)), operation('sale', { lines: [] }, new Date(1)),
      operation('stock', { variantId: uuidv7(), name: 'Disparu', quantity: 1, reason: 'test' }, new Date(2)), other,
    ]);
    expect(results.map((r) => r.status)).toEqual(['conflict', 'conflict', 'conflict', 'applied']);
    expect((await syncOperations(seller, [other]))[0]).toMatchObject({ status: 'retry' });
    expect(await resolveOfflineConflict(admin, results[2]!.id, { kind: 'dismiss', reason: 'Article retiré du catalogue' })).toMatchObject({ status: 'dismissed' });
  });
});
