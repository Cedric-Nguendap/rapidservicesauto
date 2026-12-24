import type { Metadata } from 'next';
import { listNewsletters, NEWSLETTER_LIMITS, newsletterAudience } from '@/modules/engagement';
import { requireStaff } from '@/modules/identity/session';
import { Card, DataTable, formatDateTime, PageHeader, Pill, TabLinks } from '@/ui/display';
import { ActionForm, SubmitButton, TextArea, TextField } from '@/ui/form';
import { PROMOTION_TABS } from '../tabs';
import { sendNewsletterAction } from './actions';
import { formatNumber } from '@/platform/money';

export const metadata: Metadata = { title: 'Newsletter' };

export default async function NewsletterPage() {
  const actor = await requireStaff('promotions.manage');
  const [audience, campaigns] = await Promise.all([newsletterAudience(actor), listNewsletters(actor)]);
  const plural = audience > 1 ? 's' : '';
  return (
    <>
      <PageHeader title="Promotions et codes promo" subtitle="La newsletter ne part qu’aux clients ayant accepté les e-mails commerciaux." />
      <TabLinks items={PROMOTION_TABS} current="/admin/promotions/newsletter" />
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_420px]">
        <DataTable rows={campaigns} rowKey={(r) => r.id} empty="Aucune newsletter envoyée" columns={[
          { header: 'Objet', primary: true, cell: (r) => <span className="font-semibold">{r.subject}</span> },
          { header: 'Programmée le', cell: (r) => formatDateTime(r.createdAt) },
          { header: 'Envoyés', align: 'right', cell: (r) => `${r.sent} / ${r.audience}` },
          { header: 'Statut', cell: (r) => r.status === 'sent' ? <Pill tone="success">Envoyée</Pill> : <Pill tone="info">En cours</Pill> },
        ]} />
        <Card title="Nouvelle newsletter">
          <p className="text-sm text-steel-600">
            {audience === 0
              ? 'Aucun client n’a encore accepté de recevoir les e-mails commerciaux.'
              : `${formatNumber(audience)} client${plural} abonné${plural} la recevr${audience > 1 ? 'ont' : 'a'}. Un lien de désabonnement est ajouté automatiquement.`}
          </p>
          <ActionForm action={sendNewsletterAction} success="toast" resetOnSuccess>
            <TextField label="Objet" name="subject" required maxLength={NEWSLETTER_LIMITS.subject} />
            <TextArea label="Message" name="message" required rows={10} maxLength={NEWSLETTER_LIMITS.message} hint="Texte simple ; les liens sont recopiés tels quels." />
            <SubmitButton size="sm" className="self-start" disabled={audience === 0}>Envoyer la newsletter</SubmitButton>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
