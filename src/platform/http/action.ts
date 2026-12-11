import 'server-only';
import { unstable_rethrow } from 'next/navigation';
import { z } from 'zod';
import { AppError, toAppError } from '@/platform/errors';
import { logger } from '@/platform/logger';

/** État renvoyé par toutes les Server Actions de formulaire (consommé par <ActionForm>). */
export interface ActionState {
  ok?: boolean;
  message?: string;
  fieldErrors?: Record<string, string>;
  data?: Record<string, unknown>;
}

/**
 * Exécute un cas d'usage depuis une Server Action : convertit les erreurs métier en état lisible,
 * journalise les erreurs inattendues et laisse passer les redirections Next.js.
 */
export async function runAction(
  fn: () => Promise<ActionState | string | void>,
): Promise<ActionState> {
  try {
    const result = await fn();
    if (typeof result === 'string') return { ok: true, message: result };
    return { ok: true, ...result };
  } catch (error) {
    unstable_rethrow(error);
    if (!(error instanceof AppError)) logger.error('Erreur inattendue dans une action', { error });
    const appError = toAppError(error);
    return {
      ok: false,
      message: appError.message,
      fieldErrors: appError.details?.fieldErrors as Record<string, string> | undefined,
    };
  }
}

/**
 * Convertit un FormData en objet. Les noms répétés ou suffixés par `[]` deviennent des tableaux,
 * les champs vides deviennent `undefined`.
 */
export function formToObject(form: FormData): Record<string, unknown> {
  const output: Record<string, unknown> = {};
  for (const key of new Set(form.keys())) {
    if (key.startsWith('$ACTION')) continue;
    const values = form.getAll(key).map((v) => (typeof v === 'string' ? v.trim() : v));
    if (key.endsWith('[]')) output[key.slice(0, -2)] = values.filter((v) => v !== '');
    else output[key] = values.at(-1) === '' ? undefined : values.at(-1);
  }
  return output;
}

export function validate<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const parsed = schema.safeParse(input);
  if (parsed.success) return parsed.data;
  const fieldErrors: Record<string, string> = {};
  for (const issue of parsed.error.issues) {
    const key = issue.path.join('.') || '_';
    fieldErrors[key] ??= issue.message;
  }
  throw new AppError('VALIDATION_FAILED', fieldErrors._ ?? 'Vérifiez les champs signalés.', { fieldErrors });
}

export const parseForm = <S extends z.ZodType>(schema: S, form: FormData): z.output<S> =>
  validate(schema, formToObject(form));
