import type { Metadata } from 'next';
import { requireStaff } from '@/modules/identity/session';
import { can } from '@/platform/rbac';
import { listSettings, type SettingView } from '@/platform/settings';
import { SETTING_GROUPS, settingsRegistry } from '@/platform/settings/registry';
import { Alert, Card, PageHeader, Pill, TabLinks } from '@/ui/display';
import { ActionForm, CheckboxField, SubmitButton, SwitchField, TextArea, TextField } from '@/ui/form';
import { saveSettingsAction } from './actions';
import { SETTINGS_TABS } from './tabs';

export const metadata: Metadata = { title: 'Paramètres' };

function SettingField({ setting, disabled }: { setting: SettingView; disabled: boolean }) {
  const { input } = settingsRegistry[setting.key];
  const label = <>{setting.label} {setting.status === 'missing' && <Pill tone="warning">À renseigner</Pill>}</>;
  const common = { name: setting.key, label, hint: setting.description, disabled };
  const value = setting.value;
  switch (input) {
    case 'switch': return <SwitchField {...common} defaultChecked={value === true} />;
    case 'textarea': return <TextArea {...common} defaultValue={String(value ?? '')} />;
    case 'number': return <TextField {...common} type="number" inputMode="numeric" defaultValue={value === null ? '' : String(value)} />;
    case 'payment-methods': {
      const methods = value as { mobileMoneyOnline: boolean; cashAtCounter: boolean; cashOnDelivery: boolean };
      return (
        <fieldset className="flex flex-col">
          <legend className="text-sm font-semibold">{setting.label}</legend>
          <CheckboxField name="mobileMoneyOnline" label="Mobile Money en ligne (PawaPay)" defaultChecked={methods.mobileMoneyOnline} disabled={disabled} />
          <CheckboxField name="cashAtCounter" label="Paiement à la caisse du garage" defaultChecked={methods.cashAtCounter} disabled={disabled} />
          <CheckboxField name="cashOnDelivery" label="Paiement à la livraison" defaultChecked={methods.cashOnDelivery} disabled={disabled} />
        </fieldset>
      );
    }
    default: return <TextField {...common} defaultValue={String(value ?? '')} />;
  }
}

export default async function SettingsPage() {
  const actor = await requireStaff('settings.read');
  const settings = (await listSettings()).filter((s) => s.group !== 'securite'); // Onglet dédié
  const missing = settings.filter((s) => s.status === 'missing');
  const editable = can(actor, 'settings.manage');
  return (
    <>
      <PageHeader title="Paramètres" subtitle="Règles et informations de l’entreprise. Chaque modification est tracée dans le journal d’audit." />
      <TabLinks items={SETTINGS_TABS} current="/admin/parametres" />
      {missing.length > 0 && <Alert tone="warning" title={`${missing.length} paramètre(s) à renseigner`}>Le site reste utilisable, mais les fonctions concernées sont masquées ou limitées tant que la valeur manque.</Alert>}
      <div className="grid items-start gap-5 xl:grid-cols-2">
        {Object.entries(SETTING_GROUPS).map(([group, title]) => {
          const items = settings.filter((s) => s.group === group);
          if (!items.length) return null;
          return (
            <Card key={group} title={title}>
              <ActionForm action={saveSettingsAction} success="toast">
                {items.map((s) => <input key={s.key} type="hidden" name="keys[]" value={s.key} />)}
                {items.map((s) => <SettingField key={s.key} setting={s} disabled={!editable} />)}
                {editable && <SubmitButton size="sm" className="self-start">Enregistrer</SubmitButton>}
              </ActionForm>
            </Card>
          );
        })}
      </div>
    </>
  );
}
