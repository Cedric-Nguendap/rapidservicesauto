'use client';

import {
  createContext, startTransition, useActionState, useContext, useEffect, useId, useRef, useState,
  type ComponentProps, type ReactNode,
} from 'react';
import { LoaderCircle } from 'lucide-react';
import type { ActionState } from '@/platform/http/action';
import { buttonClass, type ButtonSize, type ButtonVariant } from './button';
import { cn } from './cn';
import { ConfirmDialog } from './dialog';
import { toast } from './toast';

interface FormContextValue {
  state: ActionState;
  pending: boolean;
}
const FormContext = createContext<FormContextValue>({ state: {}, pending: false });
export const useFormContext = () => useContext(FormContext);

export type FormAction = (state: ActionState, form: FormData) => Promise<ActionState>;

/**
 * Formulaire relié à une Server Action : erreurs par champ, message global, saisie conservée en cas d'erreur.
 * `success="toast"` affiche une notification, `"inline"` un bandeau.
 */
export function ActionForm({
  action, children, success = 'inline', resetOnSuccess = false, onSuccess, confirm, confirmTone, className, ...props
}: {
  action: FormAction;
  children: ReactNode;
  success?: 'inline' | 'toast' | 'none';
  resetOnSuccess?: boolean;
  onSuccess?: (state: ActionState) => void;
  /** Question posée dans une fenêtre de confirmation avant l'envoi (« Supprimer cette adresse ? »). */
  confirm?: string;
  confirmTone?: 'default' | 'danger';
} & Omit<ComponentProps<'form'>, 'action'>) {
  // La notification part dès le retour de l'action : le formulaire peut disparaître juste après
  // (bouton « Confirmer » remplacé par l'étape suivante) sans que le message soit perdu.
  const [state, dispatch, pending] = useActionState(async (previous: ActionState, data: FormData) => {
    const next = await action(previous, data);
    if (next.ok && success === 'toast' && next.message) toast(next.message);
    return next;
  }, {} as ActionState);
  const ref = useRef<HTMLFormElement>(null);
  // Données en attente de confirmation (fenêtre « Oui, … / Non, revenir »).
  const [awaiting, setAwaiting] = useState<FormData | null>(null);
  const callback = useRef(onSuccess);
  useEffect(() => {
    callback.current = onSuccess;
  });

  useEffect(() => {
    if (state.ok) {
      if (resetOnSuccess) ref.current?.reset();
      callback.current?.(state);
    } else if (state.ok === false) {
      ref.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    }
  }, [state, resetOnSuccess]);

  return (
    <FormContext.Provider value={{ state, pending }}>
      <form
        ref={ref}
        action={dispatch}
        noValidate
        className={cn('flex flex-col gap-4', className)}
        onSubmit={(event) => {
          // Évite la remise à zéro automatique de React : la saisie est conservée en cas d'erreur.
          event.preventDefault();
          const submitter = (event.nativeEvent as SubmitEvent).submitter;
          const data = new FormData(event.currentTarget, submitter);
          if (confirm) setAwaiting(data);
          else startTransition(() => dispatch(data));
        }}
        {...props}
      >
        <FormMessage success={success} />
        {children}
      </form>
      {confirm && (
        <ConfirmDialog
          open={awaiting !== null}
          message={confirm}
          tone={confirmTone}
          onCancel={() => setAwaiting(null)}
          onConfirm={() => {
            const data = awaiting;
            setAwaiting(null);
            if (data) startTransition(() => dispatch(data));
          }}
        />
      )}
    </FormContext.Provider>
  );
}

function FormMessage({ success }: { success: 'inline' | 'toast' | 'none' }) {
  const { state } = useFormContext();
  if (!state.message || (state.ok && success !== 'inline')) return null;
  return (
    <p
      role={state.ok ? 'status' : 'alert'}
      className={cn(
        'rounded-md border px-4 py-3 text-sm',
        state.ok ? 'border-success-200 bg-success-50 text-success-700' : 'border-danger-200 bg-danger-50 text-danger-700',
      )}
    >
      {state.message}
    </p>
  );
}

export function SubmitButton({
  children, pendingLabel, variant = 'primary', size, className, ...props
}: { pendingLabel?: string; variant?: ButtonVariant; size?: ButtonSize } & ComponentProps<'button'>) {
  const { pending } = useFormContext();
  return (
    <button type="submit" {...props} disabled={pending || props.disabled} aria-busy={pending} className={buttonClass(variant, size, className)}>
      {pending && <LoaderCircle size={18} className="animate-spin" aria-hidden="true" />}
      {pending ? (pendingLabel ?? 'Envoi…') : children}
    </button>
  );
}

const control =
  'w-full min-h-12 rounded-sm border border-steel-300 bg-white px-3.5 text-base text-steel-900 placeholder:text-steel-500 transition-shadow focus:border-blue-600 focus:shadow-[0_0_0_3px_var(--color-blue-200)] focus:outline-none aria-invalid:border-danger-600 aria-invalid:bg-danger-50 disabled:bg-steel-100';

interface FieldProps {
  label: ReactNode;
  name: string;
  hint?: ReactNode;
  error?: string;
  className?: string;
}

function useField({ name, hint, error }: Pick<FieldProps, 'name' | 'hint' | 'error'>) {
  const { state } = useFormContext();
  const uid = useId();
  const message = error ?? state.fieldErrors?.[name.replace(/\[\]$/, '')];
  return {
    id: `${uid}-${name}`,
    message,
    describedBy: message || hint ? `${uid}-${name}-aide` : undefined,
  };
}

function FieldShell({
  id, label, hint, message, describedBy, required, className, children,
}: {
  id: string; label: ReactNode; hint?: ReactNode; message?: string; describedBy?: string; required?: boolean;
  className?: string; children: ReactNode;
}) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      <label htmlFor={id} className="text-sm font-semibold text-steel-900">
        {label}
        {required && <span className="text-danger-600" aria-hidden="true"> *</span>}
      </label>
      {children}
      {(message || hint) && (
        <span id={describedBy} className={cn('text-sm', message ? 'text-danger-700' : 'text-steel-500')}>
          {message ?? hint}
        </span>
      )}
    </div>
  );
}

export function TextField({ label, hint, error, className, prefix, ...props }: FieldProps & Omit<ComponentProps<'input'>, 'prefix'> & { prefix?: string }) {
  const { id, message, describedBy } = useField({ name: props.name, hint, error });
  const input = (
    <input id={id} aria-invalid={message ? true : undefined} aria-describedby={describedBy} {...props}
      className={cn(control, prefix && 'rounded-l-none')} />
  );
  return (
    <FieldShell {...{ id, label, hint, message, describedBy, className }} required={props.required}>
      {prefix ? (
        <span className="flex">
          <span className="flex items-center rounded-l-sm border border-r-0 border-steel-300 bg-steel-50 px-3 font-semibold">{prefix}</span>
          {input}
        </span>
      ) : input}
    </FieldShell>
  );
}

export function TextArea({ label, hint, error, className, ...props }: FieldProps & ComponentProps<'textarea'>) {
  const { id, message, describedBy } = useField({ name: props.name, hint, error });
  return (
    <FieldShell {...{ id, label, hint, message, describedBy, className }} required={props.required}>
      <textarea id={id} rows={4} aria-invalid={message ? true : undefined} aria-describedby={describedBy} {...props} className={cn(control, 'py-3')} />
    </FieldShell>
  );
}

export interface Option {
  value: string;
  label: string;
  disabled?: boolean;
}

export function SelectField({
  label, hint, error, className, options, placeholder, children, ...props
}: FieldProps & ComponentProps<'select'> & { options?: Option[]; placeholder?: string }) {
  const { id, message, describedBy } = useField({ name: props.name, hint, error });
  return (
    <FieldShell {...{ id, label, hint, message, describedBy, className }} required={props.required}>
      <select id={id} aria-invalid={message ? true : undefined} aria-describedby={describedBy} {...props} className={control}>
        {placeholder !== undefined && <option value="">{placeholder}</option>}
        {options?.map((o) => <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>)}
        {children}
      </select>
    </FieldShell>
  );
}

export function CheckboxField({ label, hint, error, className, type = 'checkbox', ...props }: FieldProps & Omit<ComponentProps<'input'>, 'type'> & { type?: 'checkbox' | 'radio' }) {
  const { id, message, describedBy } = useField({ name: props.name, hint, error });
  return (
    <div className={cn('flex flex-col gap-1', className)}>
      <label htmlFor={id} className="flex min-h-11 cursor-pointer items-center gap-3 text-base">
        <input id={id} type={type} aria-describedby={describedBy} aria-invalid={message ? true : undefined} {...props} className="size-5 flex-none accent-blue-600" />
        <span>{label}</span>
      </label>
      {(message || hint) && <span id={describedBy} className={cn('pl-8 text-sm', message ? 'text-danger-700' : 'text-steel-500')}>{message ?? hint}</span>}
    </div>
  );
}

export function SwitchField({ label, hint, className, ...props }: FieldProps & Omit<ComponentProps<'input'>, 'type'>) {
  const { id, describedBy } = useField({ name: props.name, hint });
  return (
    <div className={cn('flex flex-col gap-1', className)}>
      <label htmlFor={id} className="flex min-h-11 cursor-pointer items-center justify-between gap-4 text-sm font-semibold">
        <span>{label}</span>
        <input id={id} type="checkbox" role="switch" aria-describedby={describedBy} {...props} className="peer sr-only" />
        <span aria-hidden="true" className="relative h-6.5 w-11 flex-none rounded-full bg-steel-300 transition-colors peer-checked:bg-blue-600 peer-focus-visible:outline-3 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-yellow-500 after:absolute after:top-0.5 after:left-0.5 after:size-5.5 after:rounded-full after:bg-white after:transition-transform peer-checked:after:translate-x-4.5" />
      </label>
      {hint && <span id={describedBy} className="text-sm text-steel-500">{hint}</span>}
    </div>
  );
}

/** Bouton autonome déclenchant une action avec quelques champs cachés. */
export function ActionButton({
  action, fields = {}, children, variant = 'neutral', size = 'sm', confirm, className, formClassName, ...props
}: {
  action: FormAction; fields?: Record<string, string>; variant?: ButtonVariant; size?: ButtonSize; confirm?: string;
  formClassName?: string;
} & ComponentProps<'button'>) {
  return (
    <ActionForm action={action} success="toast" confirm={confirm} confirmTone={variant === 'danger' ? 'danger' : undefined} className={cn('contents', formClassName)}>
      {Object.entries(fields).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
      <SubmitButton variant={variant} size={size} className={className} pendingLabel="…" {...props}>{children}</SubmitButton>
    </ActionForm>
  );
}
