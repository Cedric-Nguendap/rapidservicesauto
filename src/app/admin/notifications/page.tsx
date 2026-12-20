import type { Metadata } from 'next';
import { CHANNEL_LABELS, EVENTS, isEventCode, listNotifications, type NotificationFilter } from '@/modules/notifications';
import { requireStaff } from '@/modules/identity/session';
import { can } from '@/platform/rbac';
import { DataTable, formatDateTime, PageHeader, Pagination, Pill, TabLinks, type Tone } from '@/ui/display';
import { ActionButton } from '@/ui/form';
import { retryNotificationAction } from './actions';
import { NOTIFICATION_TABS } from './tabs';

export const metadata: Metadata = { title: 'Notifications' };

const STATUS: Record<string, [string, Tone]> = {
  queued: ['En file', 'info'], sending: ['Envoi', 'info'], sent: ['Envoyée', 'success'], failed: ['Échec', 'danger'], skipped: ['Non envoyée', 'neutral'],
};

export default async function NotificationsPage({ searchParams }: { searchParams: Promise<{ statut?: string; page?: string }> }) {
  const actor = await requireStaff('settings.read');
  const params = await searchParams;
  const status = ['failed', 'sent', 'queued', 'skipped'].find((s) => s === params.statut) as NotificationFilter | undefined;
  const page = Math.max(1, Number(params.page) || 1);
  const { rows, pageCount } = await listNotifications(actor, { page, status });
  return (
    <>
      <PageHeader title="Notifications" subtitle="E-mails, SMS et messages WhatsApp envoyés aux clients et au personnel" />
      <TabLinks items={NOTIFICATION_TABS} current={status === 'failed' ? '/admin/notifications?statut=failed' : '/admin/notifications'} />
      <DataTable rows={rows} rowKey={(n) => n.id} empty="Aucune notification" columns={[
        { header: 'Date', cell: (n) => formatDateTime(n.createdAt) },
        { header: 'Événement', primary: true, cell: (n) => (isEventCode(n.eventCode) ? EVENTS[n.eventCode].label : n.eventCode) },
        { header: 'Canal', cell: (n) => CHANNEL_LABELS[n.channel] },
        { header: 'Destinataire', cell: (n) => n.recipient },
        { header: 'État', cell: (n) => <span className="flex flex-col gap-1"><Pill tone={STATUS[n.status]?.[1]}>{n.status === 'sent' && n.readAt ? 'Lue' : n.status === 'sent' && n.deliveredAt ? 'Livrée' : STATUS[n.status]?.[0] ?? n.status}</Pill>{(n.status === 'failed' ? n.lastError : n.skipReason) && <small className="text-steel-500">{n.status === 'failed' ? n.lastError : n.skipReason}</small>}</span> },
        { header: '', cell: (n) => n.status === 'failed' && can(actor, 'settings.manage') && <ActionButton action={retryNotificationAction} fields={{ id: n.id }}>Relancer</ActionButton> },
      ]} />
      <Pagination page={page} pageCount={pageCount} hrefFor={(p) => `/admin/notifications?${new URLSearchParams({ ...(status ? { statut: status } : {}), page: String(p) })}`} />
    </>
  );
}
