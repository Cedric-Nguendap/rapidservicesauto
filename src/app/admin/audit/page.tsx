import type { Metadata } from 'next';
import Link from 'next/link';
import { listStaff } from '@/modules/identity';
import { requireStaff } from '@/modules/identity/session';
import { listAuditLogs } from '@/platform/audit/query';
import { buttonClass } from '@/ui/button';
import { DataTable, formatDateTime, PageHeader } from '@/ui/display';
import { TextField } from '@/ui/form';

export const metadata: Metadata = { title: "Journal d'audit" };

const ACTORS: Record<string, string> = { system: 'Système', job: 'Tâche automatique', webhook: 'PawaPay' };

export default async function AuditPage({ searchParams }: { searchParams: Promise<{ action?: string; du?: string; avant?: string; objet?: string }> }) {
  const actor = await requireStaff('audit.read');
  const params = await searchParams;
  const from = params.du && !Number.isNaN(Date.parse(params.du)) ? new Date(params.du) : null;
  const [logs, staff] = await Promise.all([
    listAuditLogs(actor, { action: params.action, entityId: params.objet || undefined, from, before: /^\d+$/.test(params.avant ?? '') ? BigInt(params.avant!) : undefined }),
    listStaff(actor),
  ]);
  const names = new Map(staff.map((s) => [s.id, s.name]));
  const last = logs.at(-1);
  const older = new URLSearchParams(Object.entries({ ...params, avant: last?.id.toString() }).filter((e): e is [string, string] => !!e[1]));
  return (
    <>
      <PageHeader title="Journal d'audit" subtitle="Opérations sensibles, en ajout seul : aucune ligne ne peut être modifiée ni supprimée." />
      <form className="flex flex-wrap items-end gap-3">
        <TextField label="Action" name="action" defaultValue={params.action} placeholder="ex. setting" />
        <TextField label="Identifiant de l’objet" name="objet" defaultValue={params.objet} />
        <TextField label="Depuis le" name="du" type="date" defaultValue={params.du} />
        <button className={buttonClass('neutral')}>Filtrer</button>
      </form>
      <DataTable rows={logs} rowKey={(l) => l.id.toString()} empty="Aucune opération enregistrée" columns={[
        { header: 'Date', cell: (l) => formatDateTime(l.occurredAt) },
        { header: 'Auteur', cell: (l) => (l.actorUserId ? (names.get(l.actorUserId) ?? 'Client') : (ACTORS[l.actorType] ?? l.actorType)) },
        { header: 'Action', primary: true, cell: (l) => <code className="font-mono text-xs">{l.action}</code> },
        { header: 'Objet', cell: (l) => <code className="font-mono text-xs break-all">{l.entityType} · {l.entityId}</code> },
        { header: 'Détail', cell: (l) => (l.changes ? <details><summary className="cursor-pointer text-blue-600">Voir</summary><pre className="max-w-lg overflow-x-auto text-left font-mono text-xs whitespace-pre-wrap">{JSON.stringify(l.changes, null, 2)}</pre></details> : '—') },
      ]} />
      {logs.length === 50 && <Link href={`/admin/audit?${older}`} className="self-center">Opérations plus anciennes</Link>}
    </>
  );
}
