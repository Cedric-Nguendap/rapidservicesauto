import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';
import { getCategoryTree, getProductForEdit, saveCategory, saveProduct } from '@/modules/catalog';
import { saveCustomer } from '@/modules/customers';
import { adjustStock } from '@/modules/inventory';
import { payments } from '@/modules/payments/infra/schema';
import { placeBackofficeOrder } from '@/modules/sales';
import { getDb } from '@/platform/db/client';
import { uuidv7 } from '@/platform/ids';
import { systemActor, type Actor } from '@/platform/rbac';
import { findByCustomerPurchaseOrder, findByNumber } from './index';

const root = systemActor('test');
const staff = (...permissions: string[]): Actor => ({ type: 'user', userId: uuidv7(), name: 'Employé', isStaff: true, permissions: new Set(permissions) as Actor['permissions'] });
const seller = staff('orders.read', 'customers.read');
const cashier = staff('payments.read');
const mechanic = staff('interventions.assigned');

let orderId: string;
let orderNumber: string;
let paymentReference: string;

beforeAll(async () => {
  await saveCategory(root, { id: null, parentId: null, name: 'Recherche', icon: null, description: null, position: 0, isActive: true });
  const categoryId = (await getCategoryTree()).find((c) => c.name === 'Recherche')!.id;
  const productId = await saveProduct(root, {
    id: null, name: 'Filtre recherche', shortDescription: null, description: null, categoryId, brandId: null, condition: 'new', axle: null, isUniversal: true, warranty: null, specs: [],
    status: 'published', isFeatured: false, newUntil: null, oemNumbers: [], compatibilities: [], relations: [],
    variants: [{ id: null, sku: 'RCH-FILTRE', barcode: null, label: null, price: 5_000n, salePrice: null, saleStartsAt: null, saleEndsAt: null, availability: 'stock', leadTimeDays: null, lowStockThreshold: null, weightG: null }],
  });
  const variantId = (await getProductForEdit(root, productId))!.variants[0]!.id;
  await adjustStock(root, { variantId, quantity: 10, type: 'initial', reason: 'test', unitCost: null, requestId: uuidv7() });
  const customerId = await saveCustomer(root, {
    id: null, type: 'business', name: 'Awa Recherche', companyName: 'Société Recherche Test', taxId: null, tradeRegister: null,
    email: null, phone: '+24166400001', internalNotes: null, source: 'counter',
  });
  ({ id: orderId, number: orderNumber } = await placeBackofficeOrder(root, {
    customerId, contactName: null, contactPhone: null, contactEmail: null, lines: [{ variantId, quantity: 1 }],
    paymentMethod: 'cash_counter', collect: 'cash_counter', handOver: false, note: null, purchaseOrderNumber: 'BC-CLIENT-777',
  }));
  paymentReference = (await getDb().select({ reference: payments.reference }).from(payments).where(eq(payments.orderId, orderId)))[0]!.reference;
});

describe('recherche par numéro émis', () => {
  it('ouvre la fiche qui porte le numéro, sans tenir compte de la casse ni des espaces', async () => {
    expect(await findByNumber(seller, orderNumber)).toBe(`/admin/commandes/${orderId}`);
    expect(await findByNumber(seller, `  ${orderNumber.toLowerCase()} `)).toBe(`/admin/commandes/${orderId}`);
  });

  it('mène d’un paiement à sa commande, ou à la liste des paiements selon les droits', async () => {
    expect(await findByNumber(seller, paymentReference)).toBe(`/admin/commandes/${orderId}`);
    expect(await findByNumber(cashier, paymentReference)).toBe(`/admin/paiements?q=${encodeURIComponent(paymentReference)}`);
  });

  it('ne trouve rien hors des droits, pour un numéro inconnu ou trop court', async () => {
    expect(await findByNumber(mechanic, orderNumber)).toBeNull();
    expect(await findByNumber(seller, 'CMD-0000-INCONNU')).toBeNull();
    expect(await findByNumber(seller, 'CMD')).toBeNull();
  });
});

describe('recherche par bon de commande client', () => {
  it('rassemble les documents qui citent le numéro du client', async () => {
    const docs = await findByCustomerPurchaseOrder(seller, 'bc-client-777');
    expect(docs).toEqual([expect.objectContaining({ kind: 'order', id: orderId, number: orderNumber, purchaseOrderNumber: 'BC-CLIENT-777', customer: 'Société Recherche Test', href: `/admin/commandes/${orderId}` })]);
    expect(await findByCustomerPurchaseOrder(seller, 'BC-CLIENT-7')).toEqual([]); // correspondance exacte
  });

  it('ne montre pas les documents que le rôle ne peut pas ouvrir', async () => {
    expect(await findByCustomerPurchaseOrder(mechanic, 'BC-CLIENT-777')).toEqual([]);
  });
});
