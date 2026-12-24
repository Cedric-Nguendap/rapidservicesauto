/**
 * Montants monétaires — règle du cahier des charges §2.3 : jamais de flottant binaire.
 *
 * - Montant stocké en `bigint`, en unité mineure de la devise.
 * - Le franc CFA (XAF) n'a pas de subdivision (exposant ISO 4217 = 0) : 1 unité = 1 FCFA.
 * - Arrondi unique et documenté : au plus proche, demi vers le haut (à confirmer avec le
 *   conseil comptable — décision B5). Toutes les fonctions qui arrondissent passent par `roundHalfUp`.
 */

export const CURRENCIES = {
  XAF: { exponent: 0, symbol: 'FCFA' },
} as const;

export type CurrencyCode = keyof typeof CURRENCIES;

export interface Money {
  readonly amount: bigint;
  readonly currency: CurrencyCode;
}

export class MoneyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MoneyError';
  }
}

export function money(amount: bigint | number | string, currency: CurrencyCode = 'XAF'): Money {
  let value: bigint;
  if (typeof amount === 'bigint') {
    value = amount;
  } else if (typeof amount === 'number') {
    if (!Number.isSafeInteger(amount)) {
      throw new MoneyError(`Montant invalide (entier attendu en unité mineure) : ${amount}`);
    }
    value = BigInt(amount);
  } else {
    if (!/^-?\d+$/.test(amount.trim())) {
      throw new MoneyError(`Montant invalide (entier attendu en unité mineure) : ${amount}`);
    }
    value = BigInt(amount.trim());
  }
  return Object.freeze({ amount: value, currency });
}

export const zero = (currency: CurrencyCode = 'XAF'): Money => money(0n, currency);

function assertSameCurrency(a: Money, b: Money): void {
  if (a.currency !== b.currency) {
    throw new MoneyError(`Devises différentes : ${a.currency} et ${b.currency}`);
  }
}

export function add(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return money(a.amount + b.amount, a.currency);
}

export function subtract(a: Money, b: Money): Money {
  assertSameCurrency(a, b);
  return money(a.amount - b.amount, a.currency);
}

export function sum(items: readonly Money[], currency: CurrencyCode = 'XAF'): Money {
  return items.reduce((total, item) => add(total, item), zero(currency));
}

export function isNegative(value: Money): boolean {
  return value.amount < 0n;
}

export function equals(a: Money, b: Money): boolean {
  return a.currency === b.currency && a.amount === b.amount;
}

export function compare(a: Money, b: Money): -1 | 0 | 1 {
  assertSameCurrency(a, b);
  return a.amount < b.amount ? -1 : a.amount > b.amount ? 1 : 0;
}

/**
 * Division entière arrondie au plus proche, demi vers le haut (en valeur absolue).
 * `denominator` doit être strictement positif.
 */
export function roundHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) throw new MoneyError('Dénominateur invalide');
  const negative = numerator < 0n;
  const absolute = negative ? -numerator : numerator;
  const quotient = (absolute * 2n + denominator) / (denominator * 2n);
  return negative ? -quotient : quotient;
}

/** Multiplie par une quantité entière (ex. 3 pièces). */
export function multiply(value: Money, quantity: number | bigint): Money {
  const factor = typeof quantity === 'bigint' ? quantity : BigInt(assertInteger(quantity));
  return money(value.amount * factor, value.currency);
}

/**
 * Multiplie par une quantité décimale exprimée en texte (ex. « 1.5 » heure de main-d'œuvre),
 * 2 décimales maximum (colonne numeric(10,2)). Le résultat est arrondi au plus proche.
 */
export function multiplyDecimal(value: Money, quantity: string): Money {
  const match = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(quantity.trim());
  if (!match) throw new MoneyError(`Quantité décimale invalide : ${quantity}`);
  const hundredths = BigInt(match[1]!) * 100n + BigInt((match[2] ?? '0').padEnd(2, '0'));
  return money(roundHalfUp(value.amount * hundredths, 100n), value.currency);
}

/** Applique un taux exprimé en points de base (1800 = 18 %). Renvoie le montant de la part. */
export function percentageOf(value: Money, basisPoints: number): Money {
  return money(roundHalfUp(value.amount * BigInt(assertInteger(basisPoints)), 10_000n), value.currency);
}

/**
 * Répartit un montant en parts proportionnelles aux poids, sans perdre ni créer d'unité
 * (les restes sont distribués aux premières parts). Utile pour ventiler une remise sur des lignes.
 */
export function allocate(value: Money, weights: readonly bigint[]): Money[] {
  if (weights.length === 0) throw new MoneyError('Aucun poids fourni');
  if (weights.some((weight) => weight < 0n)) throw new MoneyError('Poids négatif');
  const totalWeight = weights.reduce((total, weight) => total + weight, 0n);
  if (totalWeight === 0n) throw new MoneyError('La somme des poids est nulle');

  const shares = weights.map((weight) => (value.amount * weight) / totalWeight);
  let remainder = value.amount - shares.reduce((total, share) => total + share, 0n);
  const step = remainder < 0n ? -1n : 1n;
  for (let index = 0; remainder !== 0n; index = (index + 1) % shares.length) {
    if (weights[index] === 0n) continue;
    shares[index] = shares[index]! + step;
    remainder -= step;
  }
  return shares.map((share) => money(share, value.currency));
}

/** Espace insécable : sépare les milliers sans couper le nombre, bien visible dans toutes les polices. */
const NBSP = '\u00a0';

/**
 * Nombre à la française (« 120 000 », « 2,5 ») avec une espace insécable pleine :
 * l'espace fine de `toLocaleString('fr-FR')` est presque invisible dans les polices du site.
 */
export function formatNumber(value: number | bigint, options?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat('fr-FR', options).format(value).replace(/[\u202f\u00a0]/g, NBSP);
}

/** Format d'affichage : « 26 100 FCFA » (espace insécable comme séparateur de milliers). */
export function format(value: Money, options: { withSymbol?: boolean } = {}): string {
  const { exponent, symbol } = CURRENCIES[value.currency];
  const negative = value.amount < 0n;
  const digits = (negative ? -value.amount : value.amount).toString().padStart(exponent + 1, '0');
  const integerPart = exponent > 0 ? digits.slice(0, -exponent) : digits;
  const fraction = exponent > 0 ? `,${digits.slice(-exponent)}` : '';
  const grouped = integerPart.replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);
  const text = `${negative ? '−' : ''}${grouped}${fraction}`;
  return options.withSymbol === false ? text : `${text} ${symbol}`;
}

/** Sérialisation sûre pour JSON (les bigint ne sont pas sérialisables nativement). */
export function toJSON(value: Money): { amount: string; currency: CurrencyCode } {
  return { amount: value.amount.toString(), currency: value.currency };
}

function assertInteger(value: number): number {
  if (!Number.isSafeInteger(value)) throw new MoneyError(`Entier attendu : ${value}`);
  return value;
}
