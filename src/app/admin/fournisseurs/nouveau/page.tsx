import type { Metadata } from 'next';
import { requireStaff } from '@/modules/identity/session';
import { Breadcrumbs, Card, PageHeader } from '@/ui/display';
import { SupplierForm } from '../shared';

export const metadata: Metadata = { title: 'Nouveau fournisseur' };

export default async function NewSupplierPage() {
  await requireStaff('purchasing.manage');
  return (
    <>
      <Breadcrumbs items={[{ label: 'Fournisseurs', href: '/admin/fournisseurs' }, { label: 'Nouveau' }]} />
      <PageHeader title="Nouveau fournisseur" />
      <Card><SupplierForm /></Card>
    </>
  );
}
