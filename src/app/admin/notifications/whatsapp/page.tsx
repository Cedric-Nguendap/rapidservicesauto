import type { Metadata } from 'next';
import Link from 'next/link';
import { getWhatsAppOverview, VARIABLE_LABELS } from '@/modules/notifications';
import { requireStaff } from '@/modules/identity/session';
import { can } from '@/platform/rbac';
import { getSetting } from '@/platform/settings';
import { Alert, Card, PageHeader, Pill, TabLinks, type Tone } from '@/ui/display';
import { ActionButton, ActionForm, SubmitButton, SwitchField, TextArea } from '@/ui/form';
import { NOTIFICATION_TABS } from '../tabs';
import { editTemplateAction, saveChannelAction, syncTemplatesAction, toggleEventAction } from './actions';
import { AssignForm } from './assign-form';
import { AutoRefresh } from './auto-refresh';

export const metadata: Metadata = { title: 'WhatsApp' };

const STATUS: Record<string, [string, Tone]> = {
  APPROVED: ['Approuvé', 'success'], PENDING: ['En examen chez Meta', 'info'], SUBMITTING: ['Envoi à Meta…', 'info'], REJECTED: ['Refusé par Meta', 'danger'],
  ERROR: ['Soumission échouée', 'danger'], PAUSED: ['En pause', 'warning'], DISABLED: ['Désactivé par Meta', 'danger'], MISSING: ['Absent de NufiSend', 'warning'],
};
const labelOf = (status: string) => STATUS[status]?.[0] ?? status;
const TemplateStatus = ({ status }: { status: string }) => <Pill tone={STATUS[status]?.[1]}>{labelOf(status)}</Pill>;

export default async function WhatsAppPage() {
  const actor = await requireStaff('settings.read');
  const [overview, enabled, keepSms] = await Promise.all([
    getWhatsAppOverview(actor), getSetting('notifications.whatsapp_enabled'), getSetting('notifications.whatsapp_keep_sms'),
  ]);
  const editable = can(actor, 'settings.manage');
  const configured = overview.driver !== 'off';
  const fits = (format: string, withFile: boolean) => (withFile ? format === 'DOCUMENT' : format === 'NONE' || format === 'TEXT');
  return (
    <>
      <PageHeader title="Notifications" subtitle="Messages WhatsApp, envoyés par NufiSend avec des modèles approuvés par Meta." />
      <TabLinks items={NOTIFICATION_TABS} current="/admin/notifications/whatsapp" />
      {overview.submitting && <AutoRefresh />}
      {!configured && (
        <Alert tone="warning" title="NufiSend n’est pas configuré">
          Connectez le numéro WhatsApp dans NufiSend, puis enregistrez la clé d’organisation dans <Link href="/admin/parametres/integrations">Paramètres › Intégrations</Link>.
        </Alert>
      )}
      <div className="grid items-start gap-5 xl:grid-cols-2">
        <Card title="Utiliser WhatsApp" action={<Pill tone={enabled && configured ? 'success' : 'neutral'}>{enabled && configured ? 'Utilisé' : 'Non utilisé'}</Pill>}>
          <ActionForm action={saveChannelAction} success="toast">
            <SwitchField label="Envoyer les messages par WhatsApp" name="enabled" defaultChecked={enabled === true} disabled={!editable} hint="Seuls les messages dont le modèle est approuvé partent par WhatsApp." />
            <SwitchField label="Envoyer aussi le SMS" name="keepSms" defaultChecked={keepSms === true} disabled={!editable} hint="Désactivé : le SMS ne part que si WhatsApp échoue ou si le modèle n’est pas approuvé." />
            {editable && <SubmitButton size="sm" className="self-start">Enregistrer</SubmitButton>}
          </ActionForm>
        </Card>
        <Card title="Modèles">
          <p className="text-sm text-steel-700">
            La synchronisation relit les modèles de NufiSend et soumet à Meta ceux qui n’y sont pas encore. L’examen prend de quelques minutes à 24 heures ; un modèle approuvé est utilisé aussitôt.
          </p>
          <p className="text-sm font-semibold">{overview.approved} approuvé{overview.approved > 1 ? 's' : ''} · {overview.waiting} en attente</p>
          {editable && <ActionButton action={syncTemplatesAction} variant="primary" className="self-start" disabled={!configured}>Synchroniser les modèles</ActionButton>}
        </Card>
      </div>

      <Card title="Messages">
        {overview.events.map((e) => {
          const variables = e.variables.map((value) => ({ value, label: VARIABLE_LABELS[value] ?? value }));
          return (
            <details key={e.event} className="border-b border-steel-100 last:border-0">
              <summary className="flex min-h-12 cursor-pointer flex-wrap items-center gap-2">
                <span className="font-semibold">{e.label}</span>
                {e.slots.map((s) => (
                  <span key={String(s.withFile)} className="inline-flex items-center gap-1 text-sm text-steel-600">
                    {e.slots.length > 1 && (s.withFile ? 'Avec document' : 'Sans document')}
                    {s.template ? <TemplateStatus status={s.template.status} /> : <Pill>Aucun modèle</Pill>}
                  </span>
                ))}
                {e.category === 'marketing' && <Pill tone="warning">Commercial, avec consentement</Pill>}
                {!e.isActive && <Pill tone="danger">Coupé</Pill>}
              </summary>
              <div className="flex flex-col gap-6 pt-2 pb-5">
                {e.slots.map((s) => (
                  <section key={String(s.withFile)} className="flex flex-col gap-4">
                    {e.slots.length > 1 && <h3 className="font-semibold text-blue-900">{s.withFile ? 'Avec le document PDF joint' : 'Sans document'}</h3>}
                    {s.template?.reason && <Alert tone="danger" title={labelOf(s.template.status)}>{s.template.reason}</Alert>}
                    {s.template && (
                      <ActionForm action={editTemplateAction} success="toast" confirm="Soumettre ce texte à Meta ? Le modèle ne sera pas utilisable pendant l’examen.">
                        <input type="hidden" name="event" value={e.event} />
                        {s.withFile && <input type="hidden" name="withFile" value="on" />}
                        <TextArea key={s.template.text} label="Texte du modèle" name="text" rows={4} defaultValue={s.template.text} disabled={!editable} required
                          hint={`Variables : ${e.variables.filter((v) => v !== 'url' && v !== 'unsubscribeUrl').map((v) => `{{${v}}}`).join(' ')}. ${s.template.buttons.map((b) => `Bouton : ${b.text}.`).join(' ')}`} />
                        {editable && configured && <SubmitButton size="sm" className="self-start">Modifier et soumettre à Meta</SubmitButton>}
                      </ActionForm>
                    )}
                    {editable && overview.choices.length > 0 && (
                      <AssignForm key={s.template?.id ?? 'aucun'} event={e.event} withFile={s.withFile} variables={variables}
                        choices={overview.choices.filter((c) => fits(c.headerFormat, s.withFile)).map((c) => ({ id: c.id, name: c.name, body: c.body, bodyVariables: c.bodyVariables, headerVariable: c.headerVariable, usable: labelOf(c.status) }))}
                        current={s.template ? { templateId: s.template.id, variables: s.variables, headerVariable: s.boundHeaderVariable } : null} />
                    )}
                  </section>
                ))}
                {editable && (
                  <ActionButton action={toggleEventAction} fields={{ event: e.event, ...(e.isActive ? {} : { isActive: 'on' }) }} className="self-start">
                    {e.isActive ? 'Ne plus envoyer ce message par WhatsApp' : 'Envoyer ce message par WhatsApp'}
                  </ActionButton>
                )}
              </div>
            </details>
          );
        })}
      </Card>

      {overview.unassigned.length > 0 && (
        <Card title="Modèles de NufiSend sans utilisation">
          <p className="text-sm text-steel-700">Pour utiliser un de ces modèles, ouvrez le message voulu ci-dessus et choisissez-le dans « Modèle utilisé ».</p>
          <ul className="flex flex-col divide-y divide-steel-100">
            {overview.unassigned.map((t) => (
              <li key={t.id} className="flex flex-col gap-1 py-3">
                <span className="flex flex-wrap items-center gap-2"><strong className="break-all">{t.name}</strong><TemplateStatus status={t.status} />{t.headerFormat === 'DOCUMENT' && <Pill tone="info">Avec document</Pill>}</span>
                <span className="text-sm text-steel-700">{t.body}</span>
                {t.reason && <span className="text-sm text-danger-700">{t.reason}</span>}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
