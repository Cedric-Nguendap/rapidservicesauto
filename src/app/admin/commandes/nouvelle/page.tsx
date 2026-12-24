import type { Metadata } from 'next';
import { requireStaff } from '@/modules/identity/session';
import { onlinePaymentAvailable } from '@/modules/sales';
import { getSetting, getVatRateBps } from '@/platform/settings';
import { can } from '@/platform/rbac';
import { Breadcrumbs, PageHeader } from '@/ui/display';
import { NewOrderForm } from './new-order-form';

export const metadata: Metadata = { title: 'Nouvelle commande' };

export default async function NewOrderPage() {
  const actor = await requireStaff('orders.manage');
  const methods = await getSetting('payment.methods');
  return (
    <>
      <Breadcrumbs items={[{ label: 'Commandes', href: '/admin/commandes' }, { label: 'Nouvelle commande' }]} />
      <PageHeader title="Nouvelle commande" subtitle="Vente au comptoir ou commande prise par téléphone" />
      <NewOrderForm onlineAvailable={!!methods?.mobileMoneyOnline && (await onlinePaymentAvailable())} canCollect={can(actor, 'payments.collect')} vatRateBps={await getVatRateBps()} />
    </>
  );
}
