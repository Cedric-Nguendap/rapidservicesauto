import type { Metadata } from 'next';
import { CHANNEL_LABELS, listTemplates } from '@/modules/notifications';
import { requireStaff } from '@/modules/identity/session';
import { can } from '@/platform/rbac';
import { Card, PageHeader, Pill, TabLinks } from '@/ui/display';
import { ActionForm, SubmitButton, SwitchField, TextArea, TextField } from '@/ui/form';
import { saveTemplateAction } from '../actions';
import { NOTIFICATION_TABS } from '../tabs';

export const metadata: Metadata = { title: 'Textes e-mail et SMS' };

export default async function TemplatesPage() {
  const actor = await requireStaff('settings.read');
  const templates = await listTemplates(actor);
  const editable = can(actor, 'settings.manage');
  return (
    <>
      <PageHeader title="Notifications" subtitle="Textes envoyés automatiquement. Les messages de sécurité ne peuvent pas être coupés." />
      <TabLinks items={NOTIFICATION_TABS} current="/admin/notifications/modeles" />
      <Card>
        {templates.map((t) => (
          <details key={`${t.event}:${t.channel}`} className="border-b border-steel-100 last:border-0">
            <summary className="flex min-h-12 cursor-pointer flex-wrap items-center gap-2">
              <span className="font-semibold">{t.label}</span>
              <Pill tone="info">{CHANNEL_LABELS[t.channel]}</Pill>
              {t.category === 'marketing' && <Pill tone="warning">Commercial, avec consentement</Pill>}
              {!t.isActive && <Pill tone="danger">Coupé</Pill>}
              {t.customized && t.isActive && <Pill>Personnalisé</Pill>}
            </summary>
            <ActionForm action={saveTemplateAction} success="toast" className="pt-2 pb-5">
              <input type="hidden" name="event" value={t.event} /><input type="hidden" name="channel" value={t.channel} />
              {t.channel === 'email' && <TextField label="Objet" name="subject" defaultValue={t.subject} disabled={!editable} required />}
              <TextArea label="Message" name="body" rows={t.channel === 'email' ? 8 : 3} defaultValue={t.body} disabled={!editable} hint={`Variables : ${t.variables.map((v) => `{{${v}}}`).join(' ')}`} required />
              {t.category === 'security' ? <input type="hidden" name="isActive" value="on" /> : <SwitchField label="Envoyer ce message" name="isActive" defaultChecked={t.isActive} disabled={!editable} />}
              {editable && <SubmitButton size="sm" className="self-start">Enregistrer</SubmitButton>}
            </ActionForm>
          </details>
        ))}
      </Card>
    </>
  );
}
