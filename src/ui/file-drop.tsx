'use client';

import { useEffect, useId, useRef, useState, type DragEvent } from 'react';
import { FileSpreadsheet, ImagePlus, X } from 'lucide-react';
import { cn } from './cn';
import { useFormContext } from './form';

interface Props {
  name: string;
  label: string;
  hint?: string;
  /** Types acceptés (attribut `accept`). */
  accept: string;
  multiple?: boolean;
  /** Nombre maximum de fichiers. */
  max?: number;
  /** Taille maximum par fichier, en octets. */
  maxBytes?: number;
  required?: boolean;
  /** Appareil photo arrière sur mobile. */
  capture?: 'environment' | 'user';
  /** Image déjà enregistrée, affichée tant qu'aucun nouveau fichier n'est choisi. */
  currentUrl?: string | null;
  kind?: 'image' | 'document';
  className?: string;
}

interface Picked {
  file: File;
  preview: string | null;
}

const megabytes = (bytes: number) => `${(bytes / 1024 / 1024).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} Mo`;

function matches(file: File, accept: string) {
  return accept.split(',').map((a) => a.trim().toLowerCase()).some((rule) =>
    rule.startsWith('.') ? file.name.toLowerCase().endsWith(rule) : rule.endsWith('/*') ? file.type.startsWith(rule.slice(0, -1)) : file.type === rule);
}

/**
 * Zone d'envoi de fichiers : glisser-déposer ou clic (appareil photo sur mobile), aperçu des images,
 * retrait d'un fichier avant l'envoi, contrôle du format et de la taille, barre d'envoi pendant l'action.
 * Reste un vrai champ `<input type="file">` : fonctionne avec les Server Actions et sans JavaScript.
 */
export function FileDrop({
  name, label, hint, accept, multiple = false, max = multiple ? 5 : 1, maxBytes = 10 * 1024 * 1024,
  required, capture, currentUrl, kind = 'image', className,
}: Props) {
  const uid = useId();
  const input = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<Picked[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const { pending, state } = useFormContext();
  const serverError = state.fieldErrors?.[name];

  // Aperçus libérés quand ils ne servent plus.
  useEffect(() => () => picked.forEach((p) => p.preview && URL.revokeObjectURL(p.preview)), [picked]);

  // Remise à zéro du formulaire (après un envoi réussi) : la liste suit le champ.
  useEffect(() => {
    const form = input.current?.form;
    if (!form) return;
    const onReset = () => setPicked([]);
    form.addEventListener('reset', onReset);
    return () => form.removeEventListener('reset', onReset);
  }, []);

  const sync = (files: File[]) => {
    const transfer = new DataTransfer();
    files.forEach((f) => transfer.items.add(f));
    if (input.current) input.current.files = transfer.files;
    setPicked(files.map((file) => ({ file, preview: kind === 'image' && file.type.startsWith('image/') && file.type !== 'image/heic' ? URL.createObjectURL(file) : null })));
  };

  const accept_ = (incoming: File[]) => {
    const refused: string[] = [];
    const valid = incoming.filter((file) => {
      if (!matches(file, accept)) refused.push(`${file.name} : format non accepté`);
      else if (file.size > maxBytes) refused.push(`${file.name} : ${megabytes(file.size)}, maximum ${megabytes(maxBytes)}`);
      else return true;
      return false;
    });
    const merged = multiple ? [...picked.map((p) => p.file), ...valid] : valid.slice(0, 1);
    if (merged.length > max) refused.push(`${max} fichier${max > 1 ? 's' : ''} maximum`);
    setProblem(refused.length ? refused.join(' · ') : null);
    sync(merged.slice(0, max));
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    if (!pending) accept_([...event.dataTransfer.files]);
  };

  const remove = (index: number) => sync(picked.filter((_, i) => i !== index).map((p) => p.file));
  const totalBytes = picked.reduce((sum, p) => sum + p.file.size, 0);
  const message = problem ?? serverError;
  const Icon = kind === 'image' ? ImagePlus : FileSpreadsheet;

  return (
    <div className={cn('flex min-w-0 flex-col gap-2', className)}>
      <span id={`${uid}-label`} className="text-sm font-semibold text-steel-900">
        {label}{required && <span className="text-danger-600" aria-hidden="true"> *</span>}
      </span>

      <label
        htmlFor={uid}
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={cn(
          'flex min-h-28 cursor-pointer flex-col items-center justify-center gap-1.5 rounded-md border-2 border-dashed px-4 py-5 text-center transition-colors',
          dragging ? 'border-blue-600 bg-blue-50' : message ? 'border-danger-600 bg-danger-50' : 'border-steel-300 bg-steel-50 hover:border-blue-600 hover:bg-blue-50',
          pending && 'pointer-events-none opacity-60',
        )}
      >
        <Icon size={28} strokeWidth={1.75} className="text-blue-600" aria-hidden="true" />
        <span className="text-sm font-semibold text-steel-900">
          {kind === 'image' ? (multiple ? 'Ajouter des photos' : 'Choisir une photo') : 'Choisir un fichier'}
          <span className="font-normal text-steel-600"> ou les glisser ici</span>
        </span>
        <span className="text-xs text-steel-500">{hint ?? `${multiple ? `${max} fichiers, ` : ''}${megabytes(maxBytes)} maximum${multiple ? ' chacun' : ''}`}</span>
        <input
          ref={input} id={uid} name={name} type="file" accept={accept} multiple={multiple} capture={capture} required={required && !picked.length}
          aria-labelledby={`${uid}-label`} aria-invalid={message ? true : undefined}
          className="sr-only" disabled={pending}
          onChange={(e) => accept_([...(e.target.files ?? [])])}
        />
      </label>

      {message && <p role="alert" className="text-sm text-danger-700">{message}</p>}

      {picked.length === 0 && currentUrl && kind === 'image' && (
        // eslint-disable-next-line @next/next/no-img-element -- aperçu d'une image déjà enregistrée, taille réduite
        <img src={currentUrl} alt="Image actuelle" className="h-24 w-auto self-start rounded-sm border border-steel-200 object-cover" />
      )}

      {picked.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label="Fichiers choisis">
          {picked.map((p, index) => (
            <li key={`${p.file.name}-${index}`} className="relative flex items-center gap-2 rounded-sm border border-steel-200 bg-white p-1.5 pr-10 text-sm">
              {p.preview
                // eslint-disable-next-line @next/next/no-img-element -- aperçu local (URL blob)
                ? <img src={p.preview} alt="" className="size-14 rounded-sm object-cover" />
                : <span className="flex size-14 items-center justify-center rounded-sm bg-steel-100"><Icon size={22} strokeWidth={1.75} className="text-steel-500" aria-hidden="true" /></span>}
              <span className="flex max-w-40 flex-col">
                <span className="truncate font-semibold">{p.file.name}</span>
                <span className="text-xs text-steel-500">{megabytes(p.file.size)}</span>
              </span>
              <button type="button" onClick={() => remove(index)} disabled={pending} aria-label={`Retirer ${p.file.name}`}
                className="absolute top-1/2 right-1 flex size-8 -translate-y-1/2 items-center justify-center rounded-sm text-steel-500 hover:bg-danger-50 hover:text-danger-700">
                <X size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}

      {pending && picked.length > 0 && (
        <div role="status" className="flex flex-col gap-1.5">
          <span className="text-sm font-semibold text-blue-900">Envoi de {picked.length} fichier{picked.length > 1 ? 's' : ''} ({megabytes(totalBytes)})…</span>
          <span className="relative h-1.5 overflow-hidden rounded-full bg-blue-100" aria-hidden="true">
            <span className="absolute inset-y-0 w-1/3 animate-[rsa-progress_1.2s_ease-in-out_infinite] rounded-full bg-blue-600" />
          </span>
        </div>
      )}
    </div>
  );
}
