import type { Metadata } from 'next';
import { CUSTOMER_SOURCES } from '@/modules/customers';
import { requireStaff } from '@/modules/identity/session';
import { Breadcrumbs, Card, PageHeader } from '@/ui/display';
import { CustomerForm } from '../customer-form';

export const metadata: Metadata = { title: 'Nouveau client' };

export default async function NewCustomerPage() {
  await requireStaff('customers.manage', 'garage.manage');
  return (
    <>
      <Breadcrumbs items={[{ label: 'Clients', href: '/admin/clients' }, { label: 'Nouveau client' }]} />
      <PageHeader title="Nouveau client" subtitle="Client de comptoir ou par téléphone, sans compte en ligne. Il pourra être rattaché à un compte s’il s’inscrit avec le même numéro." />
      <Card><CustomerForm sources={Object.entries(CUSTOMER_SOURCES).filter(([k]) => k !== 'import').map(([value, label]) => ({ value, label }))} /></Card>
    </>
  );
}
