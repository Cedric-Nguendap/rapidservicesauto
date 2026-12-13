'use client';

import { useState } from 'react';
import { Star } from 'lucide-react';
import { ActionForm, SubmitButton, TextArea, TextField } from '@/ui/form';
import { cn } from '@/ui/cn';
import { submitReviewAction } from '../actions';

const RATING_WORDS = ['Très décevant', 'Décevant', 'Correct', 'Bien', 'Excellent'];

/** Choix de la note : vrais boutons radio (clavier, lecteurs d'écran), habillés en étoiles. */
function RatingInput({ defaultValue }: { defaultValue: number }) {
  const [value, setValue] = useState(defaultValue);
  const [hover, setHover] = useState(0);
  const shown = hover || value;
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1.5 text-sm font-semibold text-steel-900">Votre note<span className="text-danger-600" aria-hidden="true"> *</span></legend>
      <div className="flex items-center gap-3">
        <div className="flex" onMouseLeave={() => setHover(0)}>
          {[1, 2, 3, 4, 5].map((n) => (
            <label key={n} className="flex size-11 cursor-pointer items-center justify-center rounded-sm has-focus-visible:outline-3 has-focus-visible:outline-blue-600"
              onMouseEnter={() => setHover(n)}>
              <input type="radio" name="rating" value={n} checked={value === n} onChange={() => setValue(n)} required className="sr-only" />
              <Star size={28} strokeWidth={1.75} fill="currentColor" aria-hidden="true" className={cn('transition-colors duration-150', n <= shown ? 'text-yellow-500' : 'text-steel-200')} />
              <span className="sr-only">{n} sur 5 : {RATING_WORDS[n - 1]}</span>
            </label>
          ))}
        </div>
        <span className="text-sm font-semibold text-steel-700" aria-hidden="true">{shown ? RATING_WORDS[shown - 1] : ''}</span>
      </div>
    </fieldset>
  );
}

export function ReviewForm({ productId, returnTo, initial }: {
  productId: string; returnTo: string; initial?: { rating: number; title: string | null; body: string } | null;
}) {
  return (
    <ActionForm action={submitReviewAction} className="flex flex-col gap-4">
      <input type="hidden" name="productId" value={productId} />
      <input type="hidden" name="suite" value={returnTo} />
      <RatingInput defaultValue={initial?.rating ?? 0} />
      <TextField label="Titre (facultatif)" name="title" maxLength={120} defaultValue={initial?.title ?? ''} />
      <TextArea label="Votre avis" name="body" required minLength={10} maxLength={2000} defaultValue={initial?.body ?? ''}
        hint="Qualité de la pièce, montage, compatibilité avec votre véhicule… Pas de coordonnées personnelles." />
      <SubmitButton className="self-start" pendingLabel="Envoi…">{initial ? 'Mettre à jour mon avis' : 'Publier mon avis'}</SubmitButton>
    </ActionForm>
  );
}
