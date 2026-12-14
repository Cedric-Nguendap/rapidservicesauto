import type { Metadata } from 'next';
import Image from 'next/image';
import { notFound } from 'next/navigation';
import { getProductForEdit } from '@/modules/catalog';
import { requireStaff } from '@/modules/identity/session';
import { can } from '@/platform/rbac';
import { ButtonLink } from '@/ui/button';
import { Alert, Breadcrumbs, Card, PageHeader } from '@/ui/display';
import { ActionButton, ActionForm, SubmitButton } from '@/ui/form';
import { FileDrop } from '@/ui/file-drop';
import { addImagesAction, deleteProductAction, imageAction } from '../actions';
import { editorOptions } from '../editor-data';
import { ProductEditor } from '../product-editor';

export const metadata: Metadata = { title: 'Produit' };
const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : '');

export default async function ProductPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ cree?: string }> }) {
  const actor = await requireStaff('catalog.read');
  const [{ id }, { cree }] = await Promise.all([params, searchParams]);
  const product = /^[0-9a-f-]{36}$/.test(id) ? await getProductForEdit(actor, id) : null;
  if (!product) notFound();
  const canEdit = can(actor, 'catalog.manage');
  return (
    <>
      <Breadcrumbs items={[{ label: 'Produits', href: '/admin/produits' }, { label: product.name }]} />
      <PageHeader title={product.name}>
        {product.status === 'published' && <ButtonLink href={`/produits/${product.slug}`} variant="neutral" size="sm" target="_blank">Voir sur le site</ButtonLink>}
        {can(actor, 'stock.read') && product.variants[0] && <ButtonLink href={`/admin/stock/${product.variants[0].id}`} variant="neutral" size="sm">Stock</ButtonLink>}
        {canEdit && (
          <ActionButton action={deleteProductAction} fields={{ id: product.id }} variant="danger"
            confirm={`Supprimer « ${product.name} » ? S’il a déjà été vendu, acheté ou mouvementé en stock, il sera archivé (retiré de la boutique) au lieu d’être effacé.`}>
            Supprimer
          </ActionButton>
        )}
      </PageHeader>
      {cree && <Alert tone="success">Produit créé. Ajoutez maintenant ses photos.</Alert>}
      <Card title="Photos">
        {product.images.length === 0 && <p className="text-sm text-steel-500">Aucune photo. La première sert de vignette dans le catalogue.</p>}
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
          {product.images.map((image, i) => (
            <li key={image.id} className="flex flex-col gap-2 rounded-sm border border-steel-200 p-2">
              <Image src={image.url} alt={image.alt} width={200} height={200} className="aspect-square w-full rounded-sm bg-steel-50 object-contain" />
              {i === 0 ? <span className="text-xs font-semibold text-success-700">Vignette</span> : canEdit && <ActionButton action={imageAction} fields={{ id: image.id, action: 'first' }}>En premier</ActionButton>}
              {canEdit && <ActionButton action={imageAction} fields={{ id: image.id, action: 'delete' }} confirm="Supprimer cette photo ?">Supprimer</ActionButton>}
            </li>
          ))}
        </ul>
        {canEdit && (
          <ActionForm action={addImagesAction} success="toast" resetOnSuccess className="flex-row flex-wrap items-end">
            <input type="hidden" name="productId" value={product.id} />
            <FileDrop name="images" label="Ajouter des photos" accept="image/jpeg,image/png,image/webp,image/heic" multiple max={10} hint="JPEG, PNG ou WebP, 10 Mo maximum par photo." />
            <SubmitButton size="sm" variant="secondary" pendingLabel="Envoi…">Envoyer</SubmitButton>
          </ActionForm>
        )}
      </Card>
      <ProductEditor canEdit={canEdit} {...await editorOptions(actor)} initial={{
        id: product.id, name: product.name, shortDescription: product.shortDescription ?? '', description: product.description ?? '', categoryId: product.categoryId,
        brandId: product.brandId, condition: product.condition, axle: product.axle, isUniversal: product.isUniversal, warranty: product.warranty ?? '', specs: product.specs,
        status: product.status, isFeatured: product.isFeatured, newUntil: day(product.newUntil), oemNumbers: product.oemNumbers,
        relations: product.relations.map((r) => ({ relatedId: r.relatedId, type: r.type })),
        compatibilities: product.compatibilities.map((c) => ({ makeId: c.makeId, modelId: c.modelId, engineId: c.engineId, yearFrom: c.yearFrom, yearTo: c.yearTo, notes: c.notes ?? '', verified: c.status === 'verified' })),
        variants: product.variants.map((v) => ({
          id: v.id, sku: v.sku, barcode: v.barcode ?? '', label: v.label ?? '', price: v.price.toString(), salePrice: v.salePrice?.toString() ?? '',
          saleStartsAt: day(v.saleStartsAt), saleEndsAt: day(v.saleEndsAt), availability: v.availability, leadTimeDays: v.leadTimeDays, lowStockThreshold: v.lowStockThreshold, weightG: v.weightG,
        })),
      }} />
    </>
  );
}
