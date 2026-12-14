import type { Metadata } from 'next';
import Link from 'next/link';
import type { Route } from 'next';
import { listZones, RATE_RULE_LABELS, type RateRule } from '@/modules/fulfillment';
import { requireStaff } from '@/modules/identity/session';
import { Card, fcfa, PageHeader, Pill, TabLinks } from '@/ui/display';
import { ActionButton, ActionForm, CheckboxField, SelectField, SubmitButton, TextArea, TextField } from '@/ui/form';
import { deleteRateRuleAction, deleteZoneAction, saveRateRuleAction, saveZoneAction } from '../actions';
import { DELIVERY_TABS } from '../tabs';

export const metadata: Metadata = { title: 'Zones et tarifs de livraison' };

const kg = (g: number | null) => (g === null ? '' : String(g / 1000).replace('.', ','));
function describe(r: RateRule) {
  const range = r.ruleType === 'by_weight'
    ? `${r.minWeightG !== null ? `dès ${kg(r.minWeightG)} kg` : ''}${r.maxWeightG !== null ? ` jusqu’à ${kg(r.maxWeightG)} kg` : ''}`
    : r.ruleType === 'by_order_amount' ? `${r.minAmount !== null ? `dès ${fcfa(r.minAmount)}` : ''}${r.maxAmount !== null ? ` sous ${fcfa(r.maxAmount)}` : ''}` : '';
  return `${RATE_RULE_LABELS[r.ruleType]}${range ? ` (${range.trim()})` : ''} : ${fcfa(r.fee)}${r.freeAboveAmount !== null ? `, offerte dès ${fcfa(r.freeAboveAmount)}` : ''}`;
}

function RuleForm({ zoneId, rule }: { zoneId: string; rule?: RateRule }) {
  return (
    <ActionForm action={saveRateRuleAction} success="toast" resetOnSuccess={!rule}>
      <input type="hidden" name="zoneId" value={zoneId} />
      {rule && <input type="hidden" name="id" value={rule.id} />}
      <div className="grid gap-3 sm:grid-cols-3">
        <SelectField label="Type" name="ruleType" defaultValue={rule?.ruleType ?? 'flat'} options={Object.entries(RATE_RULE_LABELS).map(([value, label]) => ({ value, label }))} />
        <TextField label="Frais (FCFA)" name="fee" inputMode="numeric" defaultValue={rule?.fee.toString()} required />
        <TextField label="Offerte dès (FCFA)" name="freeAboveAmount" inputMode="numeric" defaultValue={rule?.freeAboveAmount?.toString() ?? ''} />
        <TextField label="Poids min. (kg)" name="minWeightKg" inputMode="decimal" defaultValue={kg(rule?.minWeightG ?? null)} hint="Si « Selon le poids »" />
        <TextField label="Poids max. (kg)" name="maxWeightKg" inputMode="decimal" defaultValue={kg(rule?.maxWeightG ?? null)} />
        <TextField label="Priorité" name="priority" inputMode="numeric" defaultValue={String(rule?.priority ?? 0)} hint="La plus haute l’emporte" />
        <TextField label="Achat min. (FCFA)" name="minAmount" inputMode="numeric" defaultValue={rule?.minAmount?.toString() ?? ''} hint="Si « Selon le montant »" />
        <TextField label="Achat max. (FCFA, exclu)" name="maxAmount" inputMode="numeric" defaultValue={rule?.maxAmount?.toString() ?? ''} />
      </div>
      <CheckboxField label="Active" name="isActive" defaultChecked={rule?.isActive ?? true} />
      <SubmitButton size="sm" variant="secondary" className="self-start">{rule ? 'Enregistrer' : 'Ajouter le tarif'}</SubmitButton>
    </ActionForm>
  );
}

export default async function ZonesPage({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  await requireStaff('deliveries.manage');
  const zones = await listZones();
  const wantedId = (await searchParams).id;
  const current = zones.find((z) => z.id === wantedId);
  return (
    <>
      <PageHeader title="Livraisons" subtitle="Une commande n’est livrable que si une règle de sa zone la couvre : aucun tarif n’est inventé." />
      <TabLinks items={DELIVERY_TABS} current="/admin/livraisons/zones" />
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_400px]">
        <div className="flex flex-col gap-4">
          {!zones.length && <p className="rounded-sm border border-dashed border-steel-300 p-6 text-center text-steel-500">Aucune zone. Créez la première à droite.</p>}
          {zones.map((z) => (
            <Card key={z.id} title={z.name} action={<span className="flex items-center gap-3">{!z.isActive && <Pill>Désactivée</Pill>}<Link href={`/admin/livraisons/zones?id=${z.id}` as Route} className="text-sm">Modifier</Link></span>}>
              {z.areas && <p className="text-sm text-steel-700">Quartiers : {z.areas}</p>}
              <ul className="flex flex-col divide-y divide-steel-100">
                {z.rules.map((r) => (
                  <li key={r.id} className="flex flex-col gap-2 py-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <span>{describe(r)}{!r.isActive && <span className="text-steel-500"> · inactive</span>}{r.priority ? <span className="text-steel-500"> · priorité {r.priority}</span> : null}</span>
                      <ActionButton action={deleteRateRuleAction} fields={{ id: r.id }} variant="link" confirm="Supprimer ce tarif ?">Supprimer</ActionButton>
                    </div>
                    <details><summary className="cursor-pointer text-sm text-blue-600">Modifier</summary><div className="pt-3"><RuleForm zoneId={z.id} rule={r} /></div></details>
                  </li>
                ))}
                {!z.rules.length && <li className="py-2 text-sm text-warning-800">Aucun tarif : cette zone n’est pas proposée aux clients.</li>}
              </ul>
              <details className="border-t border-steel-100 pt-3"><summary className="cursor-pointer font-semibold text-blue-600">Ajouter un tarif</summary><div className="pt-3"><RuleForm zoneId={z.id} /></div></details>
            </Card>
          ))}
        </div>
        <Card title={current ? `Modifier « ${current.name} »` : 'Nouvelle zone'} action={current && <Link href="/admin/livraisons/zones">Nouvelle</Link>}>
          <ActionForm key={current?.id ?? 'new'} action={saveZoneAction} success="toast" resetOnSuccess={!current}>
            {current && <input type="hidden" name="id" value={current.id} />}
            <TextField label="Nom" name="name" defaultValue={current?.name} required placeholder="Libreville centre" />
            <TextArea label="Quartiers couverts" name="areas" rows={3} defaultValue={current?.areas ?? ''} hint="Affichés au client pour choisir sa zone." />
            <TextField label="Description" name="description" defaultValue={current?.description ?? ''} />
            <TextField label="Ordre d’affichage" name="position" inputMode="numeric" defaultValue={String(current?.position ?? 0)} />
            <CheckboxField label="Active" name="isActive" defaultChecked={current?.isActive ?? true} />
            <SubmitButton size="sm" className="self-start">Enregistrer</SubmitButton>
          </ActionForm>
          {current && (
            <div className="border-t border-steel-100 pt-4">
              <ActionButton action={deleteZoneAction} fields={{ id: current.id }} variant="danger"
                confirm={`Supprimer la zone « ${current.name} » et ses tarifs ? Si des commandes y ont été livrées, elle sera seulement désactivée.`}>
                Supprimer la zone
              </ActionButton>
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
