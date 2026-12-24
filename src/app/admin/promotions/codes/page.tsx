import type { Metadata } from 'next';
import Link from 'next/link';
import type { Route } from 'next';
import { requireStaff } from '@/modules/identity/session';
import { DISCOUNT_TYPES, listCoupons } from '@/modules/pricing';
import { toLocalInput } from '@/platform/time';
import { Card, DataTable, fcfa, formatDate, PageHeader, Pill, TabLinks } from '@/ui/display';
import { ActionButton, ActionForm, CheckboxField, SelectField, SubmitButton, TextField } from '@/ui/form';
import { deleteCouponAction, saveCouponAction } from '../actions';
import { PROMOTION_TABS, STATUS } from '../tabs';
import { formatNumber } from '@/platform/money';

export const metadata: Metadata = { title: 'Codes promo' };

const discount = (c: { type: string; value: number }) =>
  c.type === 'free_shipping' ? 'Livraison offerte' : c.type === 'percentage' ? `−${formatNumber(c.value / 100)} %` : `−${fcfa(BigInt(c.value))}`;

export default async function CouponsPage({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const actor = await requireStaff('promotions.manage');
  const list = await listCoupons(actor);
  const wantedId = (await searchParams).id;
  const current = list.find((c) => c.id === wantedId);
  return (
    <>
      <PageHeader title="Promotions et codes promo" subtitle="Un code promo ne se cumule pas avec les articles déjà en promotion." />
      <TabLinks items={PROMOTION_TABS} current="/admin/promotions/codes" />
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_420px]">
        <DataTable rows={list} rowKey={(r) => r.id} empty="Aucun code promo" columns={[
          { header: 'Code', primary: true, cell: (r) => <Link href={`/admin/promotions/codes?id=${r.id}` as Route} className="font-mono font-semibold">{r.code}</Link> },
          { header: 'Remise', cell: discount },
          { header: 'Utilisations', align: 'right', cell: (r) => `${r.usedCount}${r.usageLimitTotal ? ` / ${r.usageLimitTotal}` : ''}` },
          { header: 'Remises accordées', align: 'right', cell: (r) => fcfa(r.redeemed) },
          { header: 'Validité', cell: (r) => `${formatDate(r.startsAt)} → ${r.endsAt ? formatDate(r.endsAt) : 'sans fin'}` },
          { header: 'Statut', cell: (r) => <Pill tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Pill> },
        ]} />
        <Card title={current ? `Modifier ${current.code}` : 'Nouveau code promo'} action={current && <Link href="/admin/promotions/codes">Nouveau</Link>}>
          <ActionForm key={current?.id ?? 'new'} action={saveCouponAction} success="toast" resetOnSuccess={!current}>
            {current && <input type="hidden" name="id" value={current.id} />}
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField label="Code" name="code" defaultValue={current?.code} required autoCapitalize="characters" hint="Lettres, chiffres, tirets" />
              <TextField label="Libellé" name="label" defaultValue={current?.label} required />
              <SelectField label="Type" name="type" defaultValue={current?.type ?? 'percentage'} options={Object.entries(DISCOUNT_TYPES).map(([value, label]) => ({ value, label }))} />
              <TextField label="Remise" name="value" inputMode="decimal" defaultValue={current && current.type !== 'free_shipping' ? String(current.type === 'percentage' ? current.value / 100 : current.value).replace('.', ',') : ''} hint="10 pour −10 %, ou montant en FCFA" />
              <TextField label="Achat minimum (FCFA)" name="minOrderAmount" inputMode="numeric" defaultValue={current?.minOrderAmount?.toString() ?? ''} />
              <TextField label="Remise maximum (FCFA)" name="maxDiscountAmount" inputMode="numeric" defaultValue={current?.maxDiscountAmount?.toString() ?? ''} />
              <TextField label="Utilisations au total" name="usageLimitTotal" inputMode="numeric" defaultValue={current?.usageLimitTotal?.toString() ?? ''} hint="Vide = illimité" />
              <TextField label="Par client" name="usageLimitPerCustomer" inputMode="numeric" defaultValue={current?.usageLimitPerCustomer?.toString() ?? ''} hint="Exige un client connecté" />
              <TextField label="Début" name="startsAt" type="datetime-local" required defaultValue={toLocalInput(current?.startsAt ?? new Date())} />
              <TextField label="Fin" name="endsAt" type="datetime-local" defaultValue={toLocalInput(current?.endsAt)} />
            </div>
            <CheckboxField label="Actif" name="isActive" defaultChecked={current?.isActive ?? true} />
            <SubmitButton size="sm" className="self-start">Enregistrer</SubmitButton>
          </ActionForm>
          {current && (
            <div className="border-t border-steel-100 pt-4">
              <ActionButton action={deleteCouponAction} fields={{ id: current.id }} variant="danger"
                confirm={`Supprimer le code « ${current.code} » ? S’il a déjà servi, il sera seulement désactivé.`}>
                Supprimer le code
              </ActionButton>
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
