import { describe, expect, it } from 'vitest';
import { localInterventions, localStock, OPERATION_SCHEMAS, provisionalReference, saleTotal, searchLocal, type OfflineIntervention, type OfflineOperation, type OfflineProduct } from './operations';

const A = '0190a000-0000-7000-8000-00000000000a';
const B = '0190a000-0000-7000-8000-00000000000b';
const product = (id: string, name: string, available: number): OfflineProduct => ({ id, name, label: null, sku: `SKU-${name}`, barcode: null, oem: '90915YZZD4', price: '6500', available, inStock: true });
const performedAt = '2026-12-20T10:00:00.000Z';

describe('opérations hors ligne', () => {
  it('calcule le total et le numéro provisoire d’une vente', () => {
    expect(saleTotal([{ unitPrice: '6500', quantity: 2 }, { unitPrice: '1000', quantity: 1 }])).toBe(14_000n);
    expect(saleTotal([{ unitPrice: '6500', quantity: 2 }, { unitPrice: '1000', quantity: 1 }], 1800)).toBe(16_520n); // + TVA 18 %
    expect(provisionalReference(A)).toBe('HL-0190A000');
  });

  it('refuse une vente sans article et un mouvement nul', () => {
    const sale = { customerId: null, contactName: 'A', contactPhone: '077000000', method: 'cash_counter', note: '' };
    expect(OPERATION_SCHEMAS.sale.safeParse({ ...sale, lines: [] }).success).toBe(false);
    expect(OPERATION_SCHEMAS.stock.safeParse({ variantId: A, name: 'x', quantity: 0, reason: 'x' }).success).toBe(false);
  });

  it('cherche sans accents, par mots et par référence', () => {
    const rows = [product(A, 'Filtre à huile', 3), product(B, 'Batterie', 1)];
    const fields = (p: OfflineProduct) => [p.name, p.sku, p.oem];
    expect(searchLocal(rows, 'huile filtre a', fields)).toEqual([rows[0]]);
    expect(searchLocal(rows, '90915-yzzd4', fields)).toHaveLength(2);
    expect(searchLocal(rows, 'pneu', fields)).toEqual([]);
    expect(searchLocal(rows, '', fields, 1)).toHaveLength(1);
  });

  it('corrige le stock et les interventions affichés avec les opérations en attente', () => {
    const waiting: OfflineOperation[] = [
      { id: A, type: 'sale', performedAt, payload: { customerId: null, contactName: 'A', contactPhone: null, method: 'cash_counter', note: null, vatRateBps: null, lines: [{ variantId: A, name: 'x', quantity: 2, unitPrice: '1' }, { variantId: 'disparu', name: 'x', quantity: 1, unitPrice: '1' }] } },
      { id: B, type: 'stock', performedAt, payload: { variantId: A, name: 'x', quantity: 5, reason: 'Réassort' } },
      { id: A, type: 'intervention.phase', performedAt, payload: { interventionId: B, number: 'INT-1', to: 'diagnosis' } },
      { id: B, type: 'intervention.task', performedAt, payload: { interventionId: B, number: 'INT-1', taskId: 't', description: 'x', status: 'done' } },
    ];
    expect([...localStock([product(A, 'x', 3)], waiting)]).toEqual([[A, 6]]);
    const sheet: OfflineIntervention = { id: B, number: 'INT-1', phase: 'intake', contactName: 'A', vehicleText: null, reportedProblem: null, diagnosis: null, workToDo: null, tasks: [{ id: 't', description: 'x', status: 'todo' }] };
    expect(localInterventions([sheet], waiting)[0]).toMatchObject({ phase: 'diagnosis', tasks: [{ status: 'done' }] });
    expect(sheet.phase).toBe('intake');
  });
});
