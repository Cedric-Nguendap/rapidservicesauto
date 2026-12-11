import type { Metadata } from 'next';
import { requireStaff } from '@/modules/identity/session';
import { can } from '@/platform/rbac';
import { Card, PageHeader } from '@/ui/display';
import { ContentForm } from '../content-form';

export const metadata: Metadata = { title: 'Nouveau contenu' };

export default async function NewContentPage({ searchParams }: { searchParams: Promise<{ type?: string }> }) {
  const actor = await requireStaff('content.edit', 'content.manage');
  const kind = (await searchParams).type === 'article' ? 'article' : 'page';
  return (
    <>
      <PageHeader title={kind === 'page' ? 'Nouvelle page' : 'Nouvel article'} />
      <Card><ContentForm kind={kind} values={null} canPublish={can(actor, 'content.manage')} /></Card>
    </>
  );
}
