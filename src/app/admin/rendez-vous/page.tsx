import type { Metadata, Route } from 'next';
import Link from 'next/link';
import { APPOINTMENT_SOURCES, APPOINTMENT_STATUSES, APPOINTMENT_VIEWS, listAppointments, seesOnlyOwnAppointments, type AppointmentView } from '@/modules/garage';
import { requireStaff } from '@/modules/identity/session';
import { can } from '@/platform/rbac';
import { STATUS_TONES } from '@/app/_shared/garage';
import { ButtonLink } from '@/ui/button';
import { DataTable, formatDateTime, formatTime, PageHeader, Pill, TabLinks } from '@/ui/display';

export const metadata: Metadata = { title: 'Rendez-vous' };

const isView = (v: string | undefined): v is AppointmentView => !!v && v in APPOINTMENT_VIEWS;

export default async function AppointmentsPage({ searchParams }: { searchParams: Promise<{ vue?: string }> }) {
  const actor = await requireStaff('garage.read');
  const requested = (await searchParams).vue;
  const own = seesOnlyOwnAppointments(actor);
  const view: AppointmentView = isView(requested) ? requested : own ? 'jour' : 'a_traiter';
  const views = Object.entries(APPOINTMENT_VIEWS).filter(([key]) => !own || key !== 'a_traiter');
  const list = await listAppointments(actor, view);
  return (
    <>
      <PageHeader title="Rendez-vous" subtitle={own ? 'Rendez-vous des véhicules qui vous sont affectés.' : 'Demandes reçues en ligne, rendez-vous du jour et à venir.'}>
        {can(actor, 'garage.manage') && <ButtonLink href="/admin/rendez-vous/nouveau" size="sm">Nouveau rendez-vous</ButtonLink>}
      </PageHeader>
      <TabLinks items={views.map(([key, label]) => ({ href: `/admin/rendez-vous?vue=${key}`, label }))} current={`/admin/rendez-vous?vue=${view}`} />
      <DataTable rows={list} rowKey={(a) => a.id} empty={view === 'a_traiter' ? 'Aucune demande à traiter.' : 'Aucun rendez-vous.'} columns={[
        { header: 'Rendez-vous', primary: true, cell: (a) => (
          <Link href={`/admin/rendez-vous/${a.id}` as Route} className="flex flex-col no-underline">
            <span className="font-semibold">{view === 'jour' ? formatTime(a.startsAt) : formatDateTime(a.startsAt)}</span>
            <span className="font-mono text-xs text-steel-500">{a.number}</span>
          </Link>
        ) },
        { header: 'Client', cell: (a) => <span>{a.contactName}<br /><span className="text-sm text-steel-500">{a.contactPhone}</span></span> },
        { header: 'Prestations', cell: (a) => a.services.join(', ') },
        { header: 'Poste', cell: (a) => a.resource ?? '—' },
        { header: 'Origine', cell: (a) => APPOINTMENT_SOURCES[a.source] },
        { header: 'Statut', cell: (a) => <Pill tone={STATUS_TONES[a.status]}>{APPOINTMENT_STATUSES[a.status]}</Pill> },
      ]} />
    </>
  );
}
