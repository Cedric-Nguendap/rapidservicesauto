import type { Metadata } from 'next';
import Link from 'next/link';
import { IMPORT_TYPES, listImports, type ImportType } from '@/modules/catalog';
import { requireStaff } from '@/modules/identity/session';
import { Breadcrumbs, Card, DataTable, formatDateTime, PageHeader, Pill } from '@/ui/display';
import { ActionForm, SelectField, SubmitButton } from '@/ui/form';
import { FileDrop } from '@/ui/file-drop';
import { previewImportAction } from '../actions';

export const metadata: Metadata = { title: 'Importer' };

export default async function ImportPage() {
  const actor = await requireStaff('catalog.manage');
  const imports = await listImports(actor);
  return (
    <>
      <Breadcrumbs items={[{ label: 'Produits', href: '/admin/produits' }, { label: 'Importer' }]} />
      <PageHeader title="Importer un fichier" subtitle="Excel (.xlsx) ou CSV. Rien n’est modifié avant votre confirmation." />
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Card title="1. Choisir le fichier">
          <ActionForm action={previewImportAction}>
            <SelectField label="Contenu" name="type" options={Object.entries(IMPORT_TYPES).map(([value, t]) => ({ value, label: t.label }))} />
            <FileDrop name="file" label="Fichier" accept=".xlsx,.csv" kind="document" required maxBytes={10 * 1024 * 1024} hint="Excel (.xlsx) ou CSV, 10 Mo maximum." />
            <SubmitButton className="self-start" pendingLabel="Analyse…">Analyser</SubmitButton>
          </ActionForm>
        </Card>
        <Card title="Fichiers modèles">
          <ul className="flex flex-col gap-3 text-sm">
            {(Object.entries(IMPORT_TYPES) as [ImportType, (typeof IMPORT_TYPES)[ImportType]][]).map(([type, t]) => (
              <li key={type}><a href={`/api/admin/produits/modele?type=${type}`} className="font-semibold">{t.label}</a><br /><span className="text-steel-500">{t.columns.join(' · ')}</span></li>
            ))}
          </ul>
          <p className="text-sm text-steel-500">Produits : un SKU existant met à jour le prix et les informations ; un nouveau SKU crée le produit. État : neuf, occasion, reconditionné. Statut : brouillon ou publié.</p>
        </Card>
      </div>
      <h2 className="font-display text-xl font-bold uppercase">Derniers imports</h2>
      <DataTable rows={imports} rowKey={(i) => i.id} empty="Aucun import" columns={[
        { header: 'Fichier', primary: true, cell: (i) => <Link href={`/admin/produits/import/${i.id}`}>{i.fileName}</Link> },
        { header: 'Contenu', cell: (i) => IMPORT_TYPES[i.type as ImportType]?.label ?? i.type },
        { header: 'Lignes', align: 'right', cell: (i) => i.totalRows },
        { header: 'Erreurs', align: 'right', cell: (i) => i.errors },
        { header: 'Date', cell: (i) => formatDateTime(i.createdAt) },
        { header: 'État', cell: (i) => (i.committedAt ? <Pill tone="success">Appliqué</Pill> : <Pill tone="warning">En attente</Pill>) },
      ]} />
    </>
  );
}
