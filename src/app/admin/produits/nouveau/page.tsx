import type { Metadata } from 'next';
import { requireStaff } from '@/modules/identity/session';
import { Breadcrumbs, PageHeader } from '@/ui/display';
import { editorOptions } from '../editor-data';
import { ProductEditor } from '../product-editor';

export const metadata: Metadata = { title: 'Nouveau produit' };

export default async function NewProductPage() {
  const actor = await requireStaff('catalog.manage');
  return (
    <>
      <Breadcrumbs items={[{ label: 'Produits', href: '/admin/produits' }, { label: 'Nouveau' }]} />
      <PageHeader title="Nouveau produit" subtitle="Les photos s’ajoutent après le premier enregistrement." />
      <ProductEditor canEdit {...await editorOptions(actor)} initial={{
        id: null, name: '', shortDescription: '', description: '', categoryId: '', brandId: null, condition: 'new', axle: null, isUniversal: false,
        warranty: '', specs: [], status: 'draft', isFeatured: false, newUntil: '', oemNumbers: [], compatibilities: [], relations: [],
        variants: [{ id: null, sku: '', barcode: '', label: '', price: '', salePrice: '', saleStartsAt: '', saleEndsAt: '', availability: 'stock', leadTimeDays: null, lowStockThreshold: null, weightG: null }],
      }} />
    </>
  );
}
