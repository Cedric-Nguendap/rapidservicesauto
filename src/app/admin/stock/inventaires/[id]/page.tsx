import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { requireStaff } from '@/modules/identity/session';
import { getCount } from '@/modules/inventory';
import { can } from '@/platform/rbac';
import { Alert, Breadcrumbs, PageHeader } from '@/ui/display';
import { ActionForm, SubmitButton } from '@/ui/form';
import { saveCountAction } from '../../actions';

export const metadata: Metadata = { title: 'Feuille de comptage' };

export default async function CountPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireStaff('stock.read');
  const { id } = await params;
  const count = /^[0-9a-f-]{36}$/.test(id) ? await getCount(actor, id) : null;
  if (!count) notFound();
  const open = count.status === 'counting' && can(actor, 'stock.manage');
  return (
    <>
      <Breadcrumbs items={[{ label: 'Inventaires', href: '/admin/stock/inventaires' }, { label: count.number }]} />
      <PageHeader title={`Inventaire ${count.number}`} subtitle={`${count.lines.length} article(s)`} />
      {count.status === 'validated' && <Alert tone="success">Inventaire validé : les écarts ont été appliqués au stock.</Alert>}
      <ActionForm action={saveCountAction} success="toast">
        <input type="hidden" name="id" value={count.id} />
        <div className="overflow-x-auto rounded-md border border-steel-200 bg-white">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs tracking-wider text-steel-500 uppercase"><th className="px-4 py-3">Article</th><th className="px-4 py-3 text-right">Attendu</th><th className="px-4 py-3">Compté</th><th className="px-4 py-3 text-right">Écart</th></tr></thead>
            <tbody>
              {count.lines.map((l) => (
                <tr key={l.id} className="border-t border-steel-100">
                  <td className="px-4 py-2"><span className="font-semibold">{l.name}{l.label && ` · ${l.label}`}</span><br /><span className="font-mono text-xs text-steel-500">{l.sku}</span></td>
                  <td className="px-4 py-2 text-right tabular-nums">{l.expected}</td>
                  <td className="px-4 py-2"><input name={`line_${l.id}`} aria-label={`Quantité comptée pour ${l.sku}`} defaultValue={l.counted ?? ''} disabled={!open} inputMode="numeric" className="min-h-11 w-24 rounded-sm border border-steel-300 px-3" /></td>
                  <td className="px-4 py-2 text-right tabular-nums">{l.counted === null ? '—' : l.counted - l.expected}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {open && (
          <div className="flex flex-wrap gap-3">
            <SubmitButton variant="neutral" size="sm" name="finish" value="0">Enregistrer le comptage</SubmitButton>
            <SubmitButton size="sm" name="finish" value="1">Valider et appliquer les écarts</SubmitButton>
          </div>
        )}
      </ActionForm>
    </>
  );
}
