import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { CONTENT_STATUSES, getContentForEdit } from '@/modules/content';
import { requireStaff } from '@/modules/identity/session';
import { can } from '@/platform/rbac';
import { ButtonLink } from '@/ui/button';
import { Breadcrumbs, Card, formatDateTime, PageHeader, Pill } from '@/ui/display';
import { ActionButton } from '@/ui/form';
import { deleteContentAction, restoreVersionAction } from '../actions';
import { ContentForm } from '../content-form';

export const metadata: Metadata = { title: 'Modifier un contenu' };

export default async function EditContentPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireStaff('content.edit', 'content.manage');
  const content = await getContentForEdit(actor, (await params).id);
  if (!content) notFound();
  const canPublish = can(actor, 'content.manage');
  const url = content.kind === 'page' ? `/${content.slug}` : `/conseils/${content.slug}`;
  return (
    <>
      <Breadcrumbs items={[{ label: 'Contenus', href: '/admin/contenus' }, { label: content.title }]} />
      <PageHeader title={content.title} subtitle={<Pill tone={content.status === 'published' ? 'success' : 'warning'}>{CONTENT_STATUSES[content.status]}</Pill>}>
        {content.status === 'published' && <ButtonLink href={url} variant="neutral" size="sm" target="_blank">Voir sur le site</ButtonLink>}
        {canPublish && (
          <ActionButton action={deleteContentAction} fields={{ id: content.id }} variant="danger"
            confirm={`Supprimer « ${content.title} » et tout son historique de versions ? S’il est publié, il disparaîtra du site. Action irréversible.`}>
            Supprimer
          </ActionButton>
        )}
      </PageHeader>
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
        <Card><ContentForm kind={content.kind} values={content} canPublish={canPublish} /></Card>
        <Card title="Versions">
          <ol className="flex flex-col divide-y divide-steel-100 text-sm">
            {content.versions.map((v, i) => (
              <li key={v.id} className="flex items-center justify-between gap-3 py-2.5">
                <span><span className="block font-semibold">{formatDateTime(v.createdAt)}</span><span className="text-steel-500">{v.author ?? 'Système'}{i === 0 && ' · actuelle'}</span></span>
                {i > 0 && (content.status !== 'published' || canPublish) && (
                  <ActionButton action={restoreVersionAction} fields={{ versionId: v.id }} confirm="Restaurer cette version du texte ?">Restaurer</ActionButton>
                )}
              </li>
            ))}
          </ol>
        </Card>
      </div>
    </>
  );
}
