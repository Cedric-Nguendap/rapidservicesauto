import type { Metadata, Route } from 'next';
import Link from 'next/link';
import { PackageCheck } from 'lucide-react';
import { requireStaff } from '@/modules/identity/session';
import { reorderSuggestions } from '@/modules/purchasing';
import { can } from '@/platform/rbac';
import { Card, DataTable, EmptyState, fcfa, PageHeader, TabLinks } from '@/ui/display';
import { ActionForm, SubmitButton } from '@/ui/form';
import { draftFromSuggestionsAction } from '../../fournisseurs/actions';
import { PURCHASING_TABS } from '../../fournisseurs/shared';

export const metadata: Metadata = { title: 'À réapprovisionner' };

type Item = Awaited<ReturnType<typeof reorderSuggestions>>['unassigned'][number];

const columns = [
  { header: 'Article', primary: true, cell: (r: Item) => (
    <Link href={`/admin/stock/${r.variantId}` as Route} className="flex flex-col no-underline"><span className="underline">{r.name}</span><span className="font-mono text-xs text-steel-500">{r.sku}</span></Link>
  ) },
  { header: 'Disponible / seuil', cell: (r: Item) => <span className="tabular-nums">{r.available} / {r.threshold}</span> },
  { header: 'Déjà commandé', cell: (r: Item) => <span className="tabular-nums">{r.incoming || '—'}</span> },
  { header: 'À commander', cell: (r: Item) => <span className="font-semibold tabular-nums">{r.suggested || '—'}</span> },
  { header: 'Dernier prix', cell: (r: Item) => <span className="tabular-nums">{r.lastUnitCost !== null ? fcfa(r.lastUnitCost) : '—'}</span> },
];

/**
 * Articles sous leur seuil d'alerte. Quantité proposée : de quoi remonter à deux fois le seuil,
 * moins ce qui est déjà commandé ; elle reste modifiable dans le bon de commande.
 */
export default async function ReorderPage() {
  const actor = await requireStaff('purchasing.read', 'purchasing.manage');
  const { groups, unassigned } = await reorderSuggestions(actor);
  const manage = can(actor, 'purchasing.manage');
  return (
    <>
      <PageHeader title="Fournisseurs et achats" subtitle="Articles sous leur seuil d’alerte" />
      <TabLinks items={PURCHASING_TABS} current="/admin/achats/reappro" />
      <p className="text-sm text-steel-700">Quantité proposée : de quoi remonter à deux fois le seuil d’alerte, moins ce qui est déjà commandé. Vous l’ajustez dans le bon de commande.</p>
      {!groups.length && !unassigned.length && <EmptyState title="Rien à réapprovisionner" icon={PackageCheck}>Aucun article n’est sous son seuil d’alerte.</EmptyState>}
      {groups.map((g) => (
        <Card key={g.supplierId} title={g.supplierName}>
          <DataTable rows={g.items} rowKey={(r) => r.variantId} columns={columns} />
          {manage && g.items.some((i) => i.suggested > 0) && (
            <ActionForm action={draftFromSuggestionsAction} success="none">
              <input type="hidden" name="supplierId" value={g.supplierId} />
              <SubmitButton size="sm" pendingLabel="Préparation…">Préparer le bon de commande</SubmitButton>
            </ActionForm>
          )}
        </Card>
      ))}
      {unassigned.length > 0 && (
        <Card title="Sans fournisseur connu">
          <p className="text-sm text-steel-500">Jamais réceptionnés via un bon de commande : ajoutez-les à la main dans le bon du fournisseur choisi.</p>
          <DataTable rows={unassigned} rowKey={(r) => r.variantId} columns={columns} />
        </Card>
      )}
    </>
  );
}
