'use client';

import { useState } from 'react';
import { APPOINTMENT_STATUSES, type AppointmentStatus } from '@/modules/garage/domain/appointments';
import { searchLocal, type OfflineAppointment, type OfflineCustomer } from '@/modules/offline/domain/operations';
import { Card, DataTable, formatDateTime } from '@/ui/display';
import { SearchBox } from './search-box';

export function CustomersTab({ customers }: { customers: OfflineCustomer[] }) {
  const [q, setQ] = useState('');
  return (
    <>
      <Card title="Clients"><SearchBox label="Rechercher un client" placeholder="Nom, téléphone, immatriculation" value={q} onChange={setQ} /></Card>
      <DataTable rows={searchLocal(customers, q, (c) => [c.name, c.phone, c.plates], 50)} rowKey={(c) => c.id} empty="Aucun client ne correspond." columns={[
        { header: 'Client', primary: true, cell: (c) => c.name },
        { header: 'Téléphone', cell: (c) => (c.phone ? <a href={`tel:${c.phone}`}>{c.phone}</a> : '—') },
        { header: 'Immatriculations', cell: (c) => <span className="font-mono text-sm">{c.plates || '—'}</span> },
      ]} />
    </>
  );
}

export function AppointmentsTab({ appointments }: { appointments: OfflineAppointment[] }) {
  return (
    <>
      <Card title="Rendez-vous"><p className="text-sm text-steel-700">Aujourd’hui et à venir, en consultation seule. Les demandes faites sur le site pendant la coupure n’apparaissent pas.</p></Card>
      <DataTable rows={appointments} rowKey={(a) => a.id} columns={[
        { header: 'Date', primary: true, cell: (a) => formatDateTime(a.startsAt ? new Date(a.startsAt) : null) },
        { header: 'Client', cell: (a) => a.contactName },
        { header: 'Téléphone', cell: (a) => (a.contactPhone ? <a href={`tel:${a.contactPhone}`}>{a.contactPhone}</a> : '—') },
        { header: 'Prestations', cell: (a) => a.services.join(', ') || '—' },
        { header: 'Véhicule', cell: (a) => a.vehicle ?? '—' },
        { header: 'Poste', cell: (a) => a.resource ?? '—' },
        { header: 'État', cell: (a) => APPOINTMENT_STATUSES[a.status as AppointmentStatus] ?? a.status },
      ]} />
    </>
  );
}
