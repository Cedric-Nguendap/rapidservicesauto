import type { Metadata } from 'next';
import { requireStaff } from '@/modules/identity/session';
import { ContentList } from '../content-list';

export const metadata: Metadata = { title: 'Conseils' };

export default async function ArticlesAdminPage() {
  return <ContentList actor={await requireStaff('content.edit', 'content.manage')} kind="article" />;
}
