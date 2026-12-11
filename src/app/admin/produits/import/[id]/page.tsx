import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getImport, IMPORT_TYPES, type ImportType } from '@/modules/catalog';
import { requireStaff } from '@/modules/identity/session';
import { Alert, Breadcrumbs, Card, DataTable, PageHeader } from '@/ui/display';
import { ActionForm, SubmitButton } from '@/ui/form';
import { commitImportAction } from '../../actions';

export const metadata: Metadata = { title: 'Aperçu de l’import' };

export default async function ImportPreviewPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireStaff('catalog.manage');
  const { id } = await params;
  const job = /^[0-9a-f-]{36}$/.test(id) ? await getImport(actor, id) : null;
  if (!job) notFound();
  const valid = job.totalRows - job.errors.length;
  return (
    <>
      <Breadcrumbs items={[{ label: 'Produits', href: '/admin/produits' }, { label: 'Importer', href: '/admin/produits/import' }, { label: job.fileName }]} />
      <PageHeader title="Aperçu de l’import" subtitle={`${IMPORT_TYPES[job.type as ImportType]?.label} · ${job.fileName}`} />
      {job.committedAt ? <Alert tone="success">Import appliqué.</Alert> : (
        <Card>
          <p><strong>{valid}</strong> ligne(s) valide(s), <strong>{job.errors.length}</strong> ligne(s) en erreur.</p>
          {job.errors.length > 0 && <Alert tone="warning">Les lignes en erreur seront ignorées. Vous pouvez aussi corriger le fichier et l’analyser de nouveau.</Alert>}
          {valid > 0 && (
            <ActionForm action={commitImportAction}>
              <input type="hidden" name="id" value={job.id} />
              <SubmitButton className="self-start" pendingLabel="Import…">Importer {valid} ligne(s)</SubmitButton>
            </ActionForm>
          )}
        </Card>
      )}
      {job.errors.length > 0 && (
        <DataTable rows={job.errors} rowKey={(e) => String(e.line)} columns={[
          { header: 'Ligne', cell: (e) => e.line },
          { header: 'Erreur', primary: true, cell: (e) => e.message },
        ]} />
      )}
    </>
  );
}
