import 'server-only';
import { getCategoryOptions, listBrands } from '@/modules/catalog';
import { getVehicleTree } from '@/modules/vehicles';
import type { Actor } from '@/platform/rbac';
import type { VehicleTree } from './product-editor';

export async function editorOptions(actor: Actor) {
  const [categories, brands, tree] = await Promise.all([getCategoryOptions(), listBrands({ includeInactive: true }), getVehicleTree(actor)]);
  const vehicles: VehicleTree[] = tree.map((m) => ({
    id: m.id, name: m.name,
    models: m.models.map((mo) => ({ id: mo.id, name: mo.name, engines: mo.engines.map((e) => ({ id: e.id, label: e.label, yearFrom: e.yearFrom, yearTo: e.yearTo })) })),
  }));
  return { categories, brands: brands.map((b) => ({ value: b.id, label: b.name })), vehicles };
}
