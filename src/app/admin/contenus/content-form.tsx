import Image from 'next/image';
import { CONTENT_STATUSES, type ContentKind, type ContentStatus } from '@/modules/content';
import { ActionForm, CheckboxField, SelectField, SubmitButton, TextArea, TextField } from '@/ui/form';
import { saveContentAction } from './actions';

interface Values {
  id: string; title: string; slug: string; excerpt: string | null; body: string; topic: string | null; seoDescription: string | null;
  showInFooter: boolean; status: ContentStatus; coverUrl: string | null;
}

export function ContentForm({ kind, values, canPublish }: { kind: ContentKind; values: Values | null; canPublish: boolean }) {
  const statuses = (Object.keys(CONTENT_STATUSES) as ContentStatus[]).filter((s) => canPublish || s === 'draft');
  return (
    <ActionForm action={saveContentAction} success="toast">
      {values && <input type="hidden" name="id" value={values.id} />}
      <input type="hidden" name="kind" value={kind} />
      <TextField label="Titre" name="title" defaultValue={values?.title} required />
      <TextField label="Adresse" name="slug" defaultValue={values?.slug} prefix={kind === 'page' ? '/' : '/conseils/'} hint="Laissée vide, elle est déduite du titre." />
      <TextArea label="Chapô" name="excerpt" rows={2} defaultValue={values?.excerpt ?? ''} hint="Résumé affiché sous le titre et dans les listes." />
      <TextArea label="Texte" name="body" rows={18} defaultValue={values?.body ?? ''} required
        hint="Texte simple : « ## Titre » pour un intertitre, « - » en début de ligne pour une liste. Le HTML simple est aussi accepté ; les scripts sont retirés." />
      {kind === 'article' && (
        <>
          <TextField label="Thème" name="topic" defaultValue={values?.topic ?? ''} placeholder="Freinage, Entretien, Climatisation…" />
          <div className="flex flex-col gap-2">
            <label htmlFor="cover" className="text-sm font-semibold">Image de couverture</label>
            {values?.coverUrl && <Image src={values.coverUrl} alt="" width={320} height={180} className="h-auto w-80 rounded-sm" />}
            <input id="cover" name="cover" type="file" accept="image/jpeg,image/png,image/webp" className="text-sm" />
            {values?.coverUrl && <CheckboxField label="Retirer l’image" name="removeCover" />}
          </div>
        </>
      )}
      <TextField label="Description pour les moteurs de recherche" name="seoDescription" defaultValue={values?.seoDescription ?? ''} hint="160 caractères environ." />
      {kind === 'page' && <CheckboxField label="Lien dans le pied de page" name="showInFooter" defaultChecked={values?.showInFooter ?? true} />}
      <SelectField label="Statut" name="status" defaultValue={values?.status ?? 'draft'} options={statuses.map((s) => ({ value: s, label: CONTENT_STATUSES[s] }))}
        hint={canPublish ? undefined : 'La publication est réservée aux responsables des contenus.'} />
      <SubmitButton className="self-start">Enregistrer</SubmitButton>
    </ActionForm>
  );
}
