import type { Metadata } from 'next';
import Image from 'next/image';
import { listBanners } from '@/modules/content';
import { requireStaff } from '@/modules/identity/session';
import { can } from '@/platform/rbac';
import { Card, formatDate, PageHeader, Pill, TabLinks } from '@/ui/display';
import { ActionButton, ActionForm, CheckboxField, SubmitButton, TextField } from '@/ui/form';
import { deleteBannerAction, saveBannerAction } from '../actions';
import { CONTENT_TABS } from '../tabs';

export const metadata: Metadata = { title: 'Bannières' };

type Banner = Awaited<ReturnType<typeof listBanners>>[number];
const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : undefined);

function BannerForm({ banner }: { banner?: Banner }) {
  return (
    <ActionForm action={saveBannerAction} success="toast" resetOnSuccess={!banner}>
      {banner && <input type="hidden" name="id" value={banner.id} />}
      <TextField label="Titre" name="title" defaultValue={banner?.title} required />
      <TextField label="Texte" name="text" defaultValue={banner?.text ?? ''} />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Bouton" name="ctaLabel" defaultValue={banner?.ctaLabel ?? ''} placeholder="Voir les promotions" />
        <TextField label="Lien" name="href" defaultValue={banner?.href ?? ''} placeholder="/boutique?promo=1" />
        <TextField label="Début" name="startsAt" type="date" defaultValue={day(banner?.startsAt ?? null)} />
        <TextField label="Fin" name="endsAt" type="date" defaultValue={day(banner?.endsAt ?? null)} />
        <TextField label="Ordre" name="position" type="number" defaultValue={banner?.position ?? 0} />
      </div>
      <div className="flex flex-col gap-2">
        <label htmlFor={`image-${banner?.id ?? 'new'}`} className="text-sm font-semibold">Image de fond</label>
        <input id={`image-${banner?.id ?? 'new'}`} name="image" type="file" accept="image/jpeg,image/png,image/webp" className="text-sm" />
        {banner?.imageUrl && <CheckboxField label="Retirer l’image" name="removeImage" />}
      </div>
      <CheckboxField label="Active" name="isActive" defaultChecked={banner?.isActive ?? true} />
      <SubmitButton size="sm" className="self-start">Enregistrer</SubmitButton>
    </ActionForm>
  );
}

export default async function BannersPage() {
  const actor = await requireStaff('content.edit', 'content.manage');
  const list = await listBanners(actor);
  const editable = can(actor, 'content.manage');
  return (
    <>
      <PageHeader title="Contenus et pages" subtitle="Trois bannières actives au plus s’affichent sous le bandeau de l’accueil." />
      <TabLinks items={CONTENT_TABS} current="/admin/contenus/bannieres" />
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_420px]">
        <div className="flex flex-col gap-3">
          {!list.length && <p className="text-sm text-steel-500">Aucune bannière.</p>}
          {list.map((b) => (
            <details key={b.id} className="rounded-sm border border-steel-200 bg-white">
              <summary className="flex min-h-14 cursor-pointer items-center gap-3 px-4">
                {b.imageUrl && <Image src={b.imageUrl} alt="" width={64} height={36} className="h-9 w-16 rounded-sm object-cover" />}
                <span className="flex-1 font-semibold">{b.title}</span>
                <span className="text-sm text-steel-500">{b.startsAt || b.endsAt ? `${formatDate(b.startsAt)} → ${formatDate(b.endsAt)}` : 'Sans limite'}</span>
                <Pill tone={b.isActive ? 'success' : 'neutral'}>{b.isActive ? 'Active' : 'Inactive'}</Pill>
              </summary>
              {editable && (
                <div className="flex flex-col gap-3 border-t border-steel-100 p-4">
                  <BannerForm banner={b} />
                  <ActionButton action={deleteBannerAction} fields={{ id: b.id }} variant="danger" confirm="Supprimer cette bannière ?" className="self-start">Supprimer</ActionButton>
                </div>
              )}
            </details>
          ))}
        </div>
        {editable && <Card title="Nouvelle bannière"><BannerForm /></Card>}
      </div>
    </>
  );
}
