'use client';

import { useEffect, useId, useRef, type ReactNode } from 'react';
import { AlertTriangle, HelpCircle, X } from 'lucide-react';
import { buttonClass } from './button';
import { cn } from './cn';

/**
 * Fenêtre modale (élément <dialog> natif : focus piégé, touche Échap, fond assombri).
 * Remplace les boîtes du navigateur (window.confirm / alert) par une fenêtre à la charte RSA.
 */
export function Dialog({
  open, onClose, title, children, footer, tone = 'default', className,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  tone?: 'default' | 'danger';
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  const Icon = tone === 'danger' ? AlertTriangle : HelpCircle;
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      // Clic sur le fond (hors de la fenêtre) : fermeture.
      onClick={(event) => { if (event.target === ref.current) onClose(); }}
      className={cn(
        'm-auto w-[min(460px,calc(100vw-2rem))] rounded-md bg-white p-0 text-steel-900 shadow-xl backdrop:bg-blue-900/60 backdrop:backdrop-blur-[2px]',
        'open:animate-[rsa-dialog-in_160ms_ease-out]',
        className,
      )}
    >
      <div className="flex gap-4 p-5">
        <span className={cn('flex size-11 flex-none items-center justify-center rounded-full', tone === 'danger' ? 'bg-danger-50 text-danger-600' : 'bg-blue-100 text-blue-700')}>
          <Icon size={22} strokeWidth={1.75} aria-hidden="true" />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-1.5 pt-1">
          <h2 id={titleId} className="font-display text-xl leading-tight font-bold tracking-wide text-blue-900 uppercase">{title}</h2>
          {children && <div className="text-base text-steel-700">{children}</div>}
        </div>
        <button type="button" onClick={onClose} aria-label="Fermer" className="-mt-1 -mr-1 flex size-10 flex-none items-center justify-center rounded-sm text-steel-500 hover:bg-steel-100">
          <X size={20} />
        </button>
      </div>
      {footer && <div className="flex flex-col-reverse gap-2 border-t border-steel-100 bg-steel-50 px-5 py-4 sm:flex-row sm:justify-end">{footer}</div>}
    </dialog>
  );
}

const VERBS = new Set(['supprimer', 'annuler', 'retirer', 'refuser', 'émettre', 'restaurer', 'rendre', 'enregistrer', 'confirmer', 'rembourser', 'envoyer', 'valider', 'clôturer', 'archiver', 'désactiver', 'réinitialiser']);
const DESTRUCTIVE = new Set(['supprimer', 'annuler', 'retirer', 'refuser', 'archiver', 'désactiver', 'réinitialiser']);

/** « Supprimer cette adresse ? » → bouton « Oui, supprimer », ton « danger ». */
export function confirmWording(message: string): { title: string; body: string | null; action: string; tone: 'default' | 'danger' } {
  const [first = '', ...rest] = message.split(/(?<=\?)\s+/);
  const verb = first.split(/\s+/)[0]?.toLowerCase() ?? '';
  const known = VERBS.has(verb);
  return {
    title: first,
    body: rest.length ? rest.join(' ') : null,
    action: known ? `Oui, ${verb}` : 'Oui, continuer',
    tone: DESTRUCTIVE.has(verb) ? 'danger' : 'default',
  };
}

/** Confirmation avant une action : question, détail éventuel, « Oui, … » / « Non, revenir ». */
export function ConfirmDialog({
  open, message, onConfirm, onCancel, tone,
}: {
  open: boolean;
  message: string;
  onConfirm: () => void;
  onCancel: () => void;
  tone?: 'default' | 'danger';
}) {
  const wording = confirmWording(message);
  const finalTone = tone ?? wording.tone;
  return (
    <Dialog open={open} onClose={onCancel} title={wording.title} tone={finalTone}
      footer={(
        <>
          <button type="button" onClick={onCancel} className={buttonClass('outline', 'md')}>Non, revenir</button>
          {/* autoFocus : Entrée confirme, comme une boîte de dialogue classique. */}
          <button type="button" autoFocus onClick={onConfirm} className={buttonClass(finalTone === 'danger' ? 'danger' : 'primary', 'md')}>{wording.action}</button>
        </>
      )}
    >
      {wording.body}
    </Dialog>
  );
}
