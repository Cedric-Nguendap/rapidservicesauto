import type { Metadata } from 'next';
import { requireStaff } from '@/modules/identity/session';
import { ContentList } from './content-list';

export const metadata: Metadata = { title: 'Pages' };

export default async function PagesPage() {
  return <ContentList actor={await requireStaff('content.edit', 'content.manage')} kind="page" />;
}
