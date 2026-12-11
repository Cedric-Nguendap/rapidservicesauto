import Link from 'next/link';
import type { Route } from 'next';
import { CONTENT_STATUSES, listContent, type ContentKind, type ContentStatus } from '@/modules/content';
import type { Actor } from '@/platform/rbac';
import { ButtonLink } from '@/ui/button';
import { DataTable, formatDateTime, PageHeader, Pill, TabLinks, type Tone } from '@/ui/display';
import { CONTENT_TABS } from './tabs';

const TONE: Record<ContentStatus, Tone> = { draft: 'warning', published: 'success', archived: 'neutral' };

export async function ContentList({ actor, kind }: { actor: Actor; kind: ContentKind }) {
  const rows = await listContent(actor, kind);
  const current = kind === 'page' ? '/admin/contenus' : '/admin/contenus/conseils';
  return (
    <>
      <PageHeader title="Contenus et pages" subtitle="Pages d’information, conseils, questions fréquentes et bannières de l’accueil.">
        <ButtonLink href={`/admin/contenus/nouveau?type=${kind}`} size="sm">{kind === 'page' ? 'Nouvelle page' : 'Nouvel article'}</ButtonLink>
      </PageHeader>
      <TabLinks items={CONTENT_TABS} current={current} />
      <DataTable rows={rows} rowKey={(r) => r.id} empty={kind === 'page' ? 'Aucune page. Créez par exemple vos CGV ou votre page « Livraison et retours ».' : 'Aucun article.'} columns={[
        { header: 'Titre', primary: true, cell: (r) => <Link href={`/admin/contenus/${r.id}` as Route} className="font-semibold">{r.title}</Link> },
        { header: 'Adresse', cell: (r) => <span className="font-mono text-xs">{kind === 'page' ? `/${r.slug}` : `/conseils/${r.slug}`}</span> },
        ...(kind === 'article' ? [{ header: 'Thème', cell: (r: (typeof rows)[number]) => r.topic ?? '—' }] : [{ header: 'Pied de page', cell: (r: (typeof rows)[number]) => (r.showInFooter ? 'Oui' : '—') }]),
        { header: 'Modifié', cell: (r) => formatDateTime(r.updatedAt) },
        { header: 'Statut', cell: (r) => <Pill tone={TONE[r.status]}>{CONTENT_STATUSES[r.status]}</Pill> },
      ]} />
    </>
  );
}
