import type { Metadata } from 'next';
import { listFaq } from '@/modules/content';
import { requireStaff } from '@/modules/identity/session';
import { can } from '@/platform/rbac';
import { Card, PageHeader, Pill, TabLinks } from '@/ui/display';
import { ActionButton, ActionForm, CheckboxField, SubmitButton, TextArea, TextField } from '@/ui/form';
import { deleteFaqAction, saveFaqAction } from '../actions';
import { CONTENT_TABS } from '../tabs';

export const metadata: Metadata = { title: 'Questions fréquentes' };

type Item = Awaited<ReturnType<typeof listFaq>>[number];

function FaqForm({ item }: { item?: Item }) {
  return (
    <ActionForm action={saveFaqAction} success="toast" resetOnSuccess={!item}>
      {item && <input type="hidden" name="id" value={item.id} />}
      <TextField label="Question" name="question" defaultValue={item?.question} required />
      <TextArea label="Réponse" name="answer" rows={4} defaultValue={item?.answer} required hint="Texte simple ou HTML simple." />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Thème" name="topic" defaultValue={item?.topic ?? ''} placeholder="Commande, Livraison, Garage…" />
        <TextField label="Ordre" name="position" type="number" defaultValue={item?.position ?? 0} />
      </div>
      <CheckboxField label="Publiée" name="isPublished" defaultChecked={item?.isPublished ?? true} />
      <SubmitButton size="sm" className="self-start">Enregistrer</SubmitButton>
    </ActionForm>
  );
}

export default async function FaqAdminPage() {
  const actor = await requireStaff('content.edit', 'content.manage');
  const items = await listFaq({ includeHidden: true });
  const editable = can(actor, 'content.manage');
  return (
    <>
      <PageHeader title="Contenus et pages" />
      <TabLinks items={CONTENT_TABS} current="/admin/contenus/faq" />
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_420px]">
        <div className="flex flex-col gap-3">
          {!items.length && <p className="text-sm text-steel-500">Aucune question pour le moment.</p>}
          {items.map((item) => (
            <details key={item.id} className="rounded-sm border border-steel-200 bg-white">
              <summary className="flex min-h-12 cursor-pointer items-center justify-between gap-3 px-4 font-semibold">
                <span>{item.question}</span>
                <span className="flex gap-2">{item.topic && <Pill>{item.topic}</Pill>}{!item.isPublished && <Pill tone="warning">Masquée</Pill>}</span>
              </summary>
              <div className="border-t border-steel-100 p-4">
                {editable ? (
                  <div className="flex flex-col gap-3">
                    <FaqForm item={item} />
                    <ActionButton action={deleteFaqAction} fields={{ id: item.id }} variant="danger" confirm="Supprimer cette question ?" className="self-start">Supprimer</ActionButton>
                  </div>
                ) : <div className="prose-rsa" dangerouslySetInnerHTML={{ __html: item.answer }} />}
              </div>
            </details>
          ))}
        </div>
        {editable && <Card title="Nouvelle question"><FaqForm /></Card>}
      </div>
    </>
  );
}
