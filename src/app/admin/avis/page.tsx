import type { Metadata, Route } from 'next';
import Link from 'next/link';
import { listReviews, REVIEW_STATUS_LABELS, REVIEW_VIEWS, reviewsEnabled, type ReviewStatus, type ReviewView } from '@/modules/engagement';
import { requireStaff } from '@/modules/identity/session';
import { buttonClass } from '@/ui/button';
import { Alert, EmptyState, formatDateTime, PageHeader, Pill, TabLinks } from '@/ui/display';
import { ActionForm, SubmitButton, TextField } from '@/ui/form';
import { Stars } from '@/ui/stars';
import { moderateReviewAction } from './actions';

export const metadata: Metadata = { title: 'Avis clients' };

const TONES: Record<ReviewStatus, 'warning' | 'success' | 'danger'> = { pending: 'warning', approved: 'success', rejected: 'danger' };
const isView = (v: string | undefined): v is ReviewView => !!v && v in REVIEW_VIEWS;

export default async function ReviewsPage({ searchParams }: { searchParams: Promise<{ vue?: string; q?: string }> }) {
  const actor = await requireStaff('content.manage');
  const params = await searchParams;
  const view: ReviewView = isView(params.vue) ? params.vue : 'a_moderer';
  const [rows, enabled] = await Promise.all([listReviews(actor, { view, q: params.q }), reviewsEnabled()]);
  const href = (vue: string) => `/admin/avis?${new URLSearchParams({ vue, ...(params.q ? { q: params.q } : {}) })}`;

  return (
    <>
      <PageHeader title="Avis clients" subtitle="Avis des clients ayant reçu l’article, publiés après relecture" />
      {!enabled && (
        <Alert tone="warning" title="Avis désactivés">Les avis ne sont ni affichés ni ouverts aux clients. Activez-les dans <Link href="/admin/parametres">Paramètres</Link>.</Alert>
      )}
      <TabLinks items={Object.entries(REVIEW_VIEWS).map(([key, label]) => ({ href: href(key), label }))} current={href(view)} />
      <form className="flex flex-wrap gap-2">
        <input type="hidden" name="vue" value={view} />
        <input name="q" type="search" defaultValue={params.q} placeholder="Produit, client ou texte de l’avis" aria-label="Rechercher" className="min-h-11 min-w-64 flex-1 rounded-sm border border-steel-300 px-3" />
        <button className={buttonClass('neutral')}>Rechercher</button>
      </form>
      {!rows.length ? (
        <EmptyState title={view === 'a_moderer' ? 'Aucun avis à modérer' : 'Aucun avis'}>Les nouveaux avis arrivent ici avant publication.</EmptyState>
      ) : (
        <ul className="flex flex-col gap-3">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-col gap-3 rounded-sm border border-steel-200 bg-white p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex min-w-0 flex-col gap-1">
                  <Link href={`/produits/${r.productSlug}#avis` as Route} target="_blank" className="font-semibold">{r.productName}</Link>
                  <span className="text-sm text-steel-500">
                    <Link href={`/admin/clients/${r.customerId}` as Route}>{r.customerName}</Link> · {formatDateTime(r.createdAt)}
                  </span>
                </div>
                <Pill tone={TONES[r.status]}>{REVIEW_STATUS_LABELS[r.status]}</Pill>
              </div>
              <div className="flex flex-col gap-1">
                <span className="flex items-center gap-2"><Stars value={r.rating} /><span className="text-sm font-semibold">{r.rating}/5</span>{r.title && <strong>{r.title}</strong>}</span>
                <p className="whitespace-pre-line">{r.body}</p>
              </div>
              {r.status === 'rejected' && r.rejectionReason && <p className="text-sm text-danger-700">Motif du refus : {r.rejectionReason}</p>}
              <ActionForm action={moderateReviewAction} success="toast" className="border-t border-steel-100 pt-3">
                <input type="hidden" name="id" value={r.id} />
                <div className="flex flex-wrap items-end gap-2">
                  {r.status !== 'approved' && <SubmitButton name="decision" value="approved">Publier</SubmitButton>}
                  {r.status !== 'rejected' && (
                    <>
                      <TextField label="Motif du refus (montré au client)" name="reason" className="min-w-64 flex-1" />
                      <SubmitButton name="decision" value="rejected" variant="danger">Refuser</SubmitButton>
                    </>
                  )}
                </div>
              </ActionForm>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
