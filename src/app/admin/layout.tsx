import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { signOutAction } from '@/app/(auth)/actions';
import { getUserPermissions } from '@/modules/identity';
import { countFailedNotifications } from '@/modules/notifications';
import { getNavCounters } from '@/modules/reporting';
import { requireStaff } from '@/modules/identity/session';
import { can } from '@/platform/rbac';
import { OfflineKeeper } from '@/features/offline/offline-keeper';
import { NavigationProgress } from '@/ui/navigation-progress';
import { Toaster } from '@/ui/toast';
import { AlertCenter } from './_components/alert-center';
import { AdminShell } from './admin-shell';
import { SEARCH_PERMISSIONS } from './recherche/permissions';
import { ADMIN_NAV, CREATE_LINKS, isAvailable } from './nav';

/** Couleur des pastilles, comme sur la maquette : à traiter (orange), alerte (rouge), demande (jaune). */
const COUNTER_TONES = { orders: 'orange', deliveries: 'orange', myDeliveries: 'orange', stock: 'danger', requests: 'yellow', appointments: 'yellow', quotes: 'yellow', interventions: 'yellow', reviews: 'yellow', returns: 'yellow' } as const;

export const metadata: Metadata = {
  title: { default: 'Back-office', template: '%s · Back-office RSA' },
  robots: { index: false, follow: false },
  // Application installable (fenêtre dédiée, épinglable à la barre des tâches) : voir public/admin.webmanifest.
  manifest: '/admin.webmanifest',
  appleWebApp: { capable: true, title: 'RSA Pro', statusBarStyle: 'black-translucent' },
  icons: { apple: '/brand/app-192.png' },
};

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const actor = await requireStaff();
  const [{ roleNames }, counters, failed] = await Promise.all([
    getUserPermissions(actor.userId!),
    getNavCounters(actor),
    can(actor, 'settings.read') ? countFailedNotifications() : 0,
  ]);
  const groups = ADMIN_NAV
    .map((g) => ({
      label: g.label,
      items: g.items.filter((i) => isAvailable(i) && can(actor, ...i.anyOf)).map(({ href, label, counter }) => ({
        href, label, count: counter && counter in counters ? counters[counter as keyof typeof counters] : undefined, tone: counter ? COUNTER_TONES[counter] : undefined,
      })),
    }))
    .filter((g) => g.items.length);
  return (
    <>
      <AdminShell
        groups={groups}
        create={CREATE_LINKS.filter((c) => isAvailable(c) && can(actor, ...c.anyOf)).map(({ href, label }) => ({ href, label }))}
        user={{ name: actor.name, role: roleNames.join(', ') || 'Sans rôle' }}
        failedNotifications={failed}
        canSearch={can(actor, ...SEARCH_PERMISSIONS)}
        signOut={signOutAction}
        alerts={<AlertCenter key={actor.userId} userId={actor.userId!} />}
        notice={<OfflineKeeper userId={actor.userId!} />}
      >
        {children}
      </AdminShell>
      <NavigationProgress />
      <Toaster />
    </>
  );
}
