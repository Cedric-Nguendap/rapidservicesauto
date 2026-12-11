import { z } from 'zod';
import { parseLocalDateTime } from './time';

z.config(z.locales.fr());

/** Champs de formulaire réutilisables (messages en français, conversions explicites). */
export const f = {
  text: (max = 200) => z.string({ error: 'Champ obligatoire' }).trim().min(1, 'Champ obligatoire').max(max),
  optText: (max = 2000) => z.string().trim().max(max).optional().transform((v) => v || null),
  id: () => z.uuid({ error: 'Sélection obligatoire' }),
  optId: () => z.uuid().optional().transform((v) => v ?? null),
  email: () => z.email({ error: 'Adresse e-mail incomplète, par ex. nom@gmail.com' }).max(200).toLowerCase(),
  optEmail: () =>
    z.email({ error: 'Adresse e-mail incomplète, par ex. nom@gmail.com' }).max(200).toLowerCase().optional()
      .transform((v) => v ?? null),
  /** Case à cocher : une case décochée est absente du formulaire et vaut `false`. */
  bool: () => z.any().optional().transform((v) => v === true || v === 'on' || v === 'true' || v === '1'),
  int: (min = 0, max = 1_000_000_000) =>
    z.coerce.number({ error: 'Nombre entier attendu' }).int('Nombre entier attendu').min(min).max(max),
  /** Champ absent ou vide → `null` (la conversion numérique de Zod transformerait `undefined` en NaN). */
  optInt: (min = 0, max = 1_000_000_000) =>
    z.preprocess(
      (v) => (v === undefined || v === null || v === '' ? undefined : v),
      z.coerce.number({ error: 'Nombre entier attendu' }).int('Nombre entier attendu').min(min).max(max).optional(),
    ).transform((v) => v ?? null),
  /** Montant en FCFA saisi avec ou sans espaces : « 26 100 ». */
  amount: () =>
    z.string({ error: 'Montant obligatoire' }).transform((v) => v.replace(/[\s  ]/g, ''))
      .pipe(z.string().regex(/^\d{1,12}$/, 'Montant entier en FCFA attendu')).transform((v) => BigInt(v)),
  optAmount: () =>
    z.string().optional().transform((v) => v?.replace(/[\s  ]/g, '') || undefined)
      .pipe(z.string().regex(/^\d{1,12}$/, 'Montant entier en FCFA attendu').optional())
      .transform((v) => (v === undefined ? null : BigInt(v))),
  decimal: () => z.string().trim().regex(/^\d{1,8}([.,]\d{1,2})?$/, 'Quantité invalide').transform((v) => v.replace(',', '.')),
  optDate: () => z.coerce.date().optional().transform((v) => v ?? null),
  /** Date et heure saisies à l'heure de Libreville (champ `datetime-local` ou `date`). */
  dateTime: () => z.string({ error: 'Date obligatoire' }).transform((v, ctx) => {
    const date = parseLocalDateTime(v);
    if (!date) ctx.addIssue({ code: 'custom', message: 'Date invalide' });
    return date ?? new Date(0);
  }),
  optDateTime: () => z.string().optional().transform((v, ctx) => {
    if (!v) return null;
    const date = parseLocalDateTime(v);
    if (!date) ctx.addIssue({ code: 'custom', message: 'Date invalide' });
    return date;
  }),
  phone: () => z.string({ error: 'Téléphone obligatoire' }).transform((v, ctx) => {
    const phone = normalizePhone(v);
    if (!phone) {
      ctx.addIssue({ code: 'custom', message: 'Numéro invalide, par ex. 077 00 00 00' });
      return z.NEVER;
    }
    return phone;
  }),
  optPhone: () => z.string().optional().transform((v, ctx) => {
    if (!v) return null;
    const phone = normalizePhone(v);
    if (!phone) {
      ctx.addIssue({ code: 'custom', message: 'Numéro invalide, par ex. 077 00 00 00' });
      return z.NEVER;
    }
    return phone;
  }),
};

/**
 * Normalise un numéro au format E.164. Sans indicatif, le Gabon (+241) est supposé.
 * Les numéros gabonais nationaux ont 9 chiffres (0 + 8) ; le 0 initial disparaît à l'international.
 */
export function normalizePhone(input: string): string | null {
  const raw = input.replace(/[\s.\-()  ]/g, '').replace(/^00/, '+');
  if (/^\+\d{8,15}$/.test(raw)) {
    const gabon = /^\+2410?(\d{8})$/.exec(raw);
    if (raw.startsWith('+241')) return gabon ? `+241${gabon[1]}` : null;
    return raw;
  }
  const national = /^0?(\d{8})$/.exec(raw);
  return national ? `+241${national[1]}` : null;
}

export const slugify = (text: string) =>
  text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 90);
