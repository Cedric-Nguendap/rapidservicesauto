import type { Metadata } from 'next';
import Link from 'next/link';
import { listStaff } from '@/modules/identity';
import { requireStaff } from '@/modules/identity/session';
import { can } from '@/platform/rbac';
import { ButtonLink } from '@/ui/button';
import { DataTable, formatDateTime, PageHeader, Pill, TabLinks, type Tone } from '@/ui/display';
import { STAFF_TABS } from './tabs';

export const metadata: Metadata = { title: 'Personnel' };

const STATUS: Record<string, [string, Tone]> = { active: ['Actif', 'success'], invited: ['Invité', 'warning'], suspended: ['Désactivé', 'danger'] };

export default async function StaffPage() {
  const actor = await requireStaff('staff.read');
  const staff = await listStaff(actor);
  return (
    <>
      <PageHeader title="Personnel et rôles">{can(actor, 'staff.manage') && <ButtonLink href="/admin/personnel/nouveau" size="sm">Inviter</ButtonLink>}</PageHeader>
      <TabLinks items={STAFF_TABS} current="/admin/personnel" />
      <DataTable rows={staff} rowKey={(s) => s.id} columns={[
        { header: 'Nom', primary: true, cell: (s) => <Link href={`/admin/personnel/${s.id}`}>{s.name}</Link> },
        { header: 'Fonction', cell: (s) => s.jobTitle ?? '—' },
        { header: 'Rôles', cell: (s) => s.roles.map((r) => r.name).join(', ') || '—' },
        { header: 'Double auth.', cell: (s) => (s.twoFactorEnabled ? 'Activée' : 'Non') },
        { header: 'Dernière connexion', cell: (s) => formatDateTime(s.lastLoginAt) },
        { header: 'État', cell: (s) => <Pill tone={STATUS[s.status]?.[1]}>{STATUS[s.status]?.[0] ?? s.status}</Pill> },
      ]} />
    </>
  );
}
