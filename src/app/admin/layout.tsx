import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { signOutAction } from '@/app/(auth)/actions';
import { getUserPermissions } from '@/modules/identity';
import { requireStaff } from '@/modules/identity/session';
import { can } from '@/platform/rbac';
import { Toaster } from '@/ui/toast';
import { AdminShell } from './admin-shell';
import { ADMIN_NAV, CREATE_LINKS } from './nav';

export const metadata: Metadata = { title: { default: 'Back-office', template: '%s · Back-office RSA' }, robots: { index: false, follow: false } };

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const actor = await requireStaff();
  const { roleNames } = await getUserPermissions(actor.userId!);
  const groups = ADMIN_NAV
    .map((g) => ({
      label: g.label,
      items: g.items.filter((i) => can(actor, ...i.anyOf)).map(({ href, label }) => ({ href, label })),
    }))
    .filter((g) => g.items.length);
  return (
    <>
      <AdminShell
        groups={groups}
        create={CREATE_LINKS.filter((c) => can(actor, ...c.anyOf)).map(({ href, label }) => ({ href, label }))}
        user={{ name: actor.name, role: roleNames.join(', ') || 'Sans rôle' }}
        failedNotifications={0}
        canSearch={can(actor, 'orders.read', 'customers.read', 'catalog.read')}
        signOut={signOutAction}
      >
        {children}
      </AdminShell>
      <Toaster />
    </>
  );
}
