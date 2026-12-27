import type { Permission } from '@/platform/rbac';

/** Droits qui donnent accès à la recherche globale : au moins une catégorie de résultats est visible. */
export const SEARCH_PERMISSIONS: Permission[] = [
  'orders.read', 'customers.read', 'catalog.read', 'invoices.read', 'interventions.manage', 'interventions.assigned', 'quotes.read',
  'purchasing.read', 'purchasing.manage', 'payments.read', 'garage.read', 'requests.manage', 'stock.read',
];
