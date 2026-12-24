/**
 * Opérations possibles sans connexion. Partagé par le serveur et le navigateur (pas de `server-only`).
 */
import { z } from 'zod';
import { vatOn } from '@/platform/money/tax';

/** Étapes d'atelier franchissables hors ligne : aucune ne demande l'accord du client, une facture ou un motif. */
export const OFFLINE_PHASES = ['diagnosis', 'awaiting_parts', 'in_progress', 'done'] as const;
export const OFFLINE_METHODS = ['cash_counter', 'card_terminal', 'other'] as const;

const optionalText = (max: number) => z.string().trim().max(max).nullable().transform((v) => v || null);

const saleSchema = z.object({
  customerId: z.uuid().nullable(),
  contactName: optionalText(120),
  contactPhone: optionalText(30),
  lines: z.array(z.object({
    variantId: z.uuid(),
    name: z.string().max(400),
    quantity: z.number().int().min(1).max(999),
    /** Prix unitaire annoncé au client, en FCFA. */
    unitPrice: z.string().regex(/^\d{1,12}$/),
  })).min(1).max(50),
  method: z.enum(OFFLINE_METHODS),
  note: optionalText(300),
  /** TVA annoncée au client (copie locale) ; absente des saisies plus anciennes = pas de TVA. */
  vatRateBps: z.number().int().min(0).max(10_000).nullable().default(null),
});
const stockSchema = z.object({
  variantId: z.uuid(),
  name: z.string().max(400),
  /** Signée : positive en entrée, négative en sortie. */
  quantity: z.number().int().min(-100_000).max(100_000).refine((n) => n !== 0),
  reason: z.string().trim().min(1).max(300),
});
const intervention = { interventionId: z.uuid(), number: z.string().max(40) };
const noteSchema = z.object({ ...intervention, body: z.string().trim().min(1).max(1900) });
const taskSchema = z.object({ ...intervention, taskId: z.uuid(), description: z.string().max(400), status: z.enum(['todo', 'done']) });
const phaseSchema = z.object({ ...intervention, to: z.enum(OFFLINE_PHASES) });

export const OPERATION_SCHEMAS = {
  sale: saleSchema,
  stock: stockSchema,
  'intervention.note': noteSchema,
  'intervention.task': taskSchema,
  'intervention.phase': phaseSchema,
} as const;
export type OperationType = keyof typeof OPERATION_SCHEMAS;
export type OperationPayload<T extends OperationType> = z.output<(typeof OPERATION_SCHEMAS)[T]>;
export const isOperationType = (type: string): type is OperationType => Object.hasOwn(OPERATION_SCHEMAS, type);

export const OPERATION_LABELS: Record<OperationType, string> = {
  sale: 'Vente au comptoir',
  stock: 'Mouvement de stock',
  'intervention.note': 'Note d’intervention',
  'intervention.task': 'Tâche d’atelier',
  'intervention.phase': 'Étape d’intervention',
};

export type OfflineOperation = {
  [T in OperationType]: { id: string; type: T; payload: OperationPayload<T>; performedAt: string };
}[OperationType];

/** Résultat renvoyé à l'appareil. `retry` : rien n'a été enregistré, l'appareil garde l'opération et la renverra. */
export interface OperationResult {
  id: string;
  status: 'applied' | 'conflict' | 'dismissed' | 'retry';
  reference: string | null;
  message: string | null;
}

/** Numéro court imprimé sur le bon provisoire, retrouvé ensuite dans la note de la commande. */
export const provisionalReference = (id: string) => `HL-${id.replaceAll('-', '').slice(0, 8).toUpperCase()}`;

/** Total payé par le client : prix hors taxes + TVA au taux de la copie locale. */
export function saleTotal(lines: { unitPrice: string; quantity: number }[], vatRateBps: number | null = null): bigint {
  const net = lines.reduce((sum, line) => sum + BigInt(line.unitPrice) * BigInt(line.quantity), 0n);
  return net + vatOn(net, vatRateBps);
}

/** Une copie locale plus ancienne ne s'ouvre plus : un compte désactivé ne peut pas continuer indéfiniment hors ligne. */
export const OFFLINE_MAX_AGE_DAYS = 7;

/* ---------- Copie locale ---------- */

export interface OfflineProduct {
  id: string;
  name: string;
  label: string | null;
  sku: string;
  barcode: string | null;
  oem: string;
  price: string;
  available: number;
  /** Vendu sur stock (sinon : sur commande). */
  inStock: boolean;
}
export interface OfflineCustomer {
  id: string;
  name: string;
  phone: string | null;
  plates: string;
}
export interface OfflineAppointment {
  id: string;
  number: string;
  startsAt: string | null;
  status: string;
  contactName: string;
  contactPhone: string | null;
  services: string[];
  vehicle: string | null;
  resource: string | null;
}
export interface OfflineIntervention {
  id: string;
  number: string;
  phase: string;
  contactName: string;
  vehicleText: string | null;
  reportedProblem: string | null;
  diagnosis: string | null;
  workToDo: string | null;
  tasks: { id: string; description: string; status: string }[];
}
export interface OfflineSnapshot {
  generatedAt: string;
  user: { id: string; name: string };
  /** Ce que la personne peut faire ; revérifié par le serveur à l'envoi. */
  allowed: { sale: boolean; stock: boolean; workshop: boolean };
  /** TVA ajoutée aux prix (hors taxes) des articles ; null ou absente : pas de TVA. */
  vatRateBps?: number | null;
  products: OfflineProduct[];
  customers: OfflineCustomer[];
  appointments: OfflineAppointment[];
  interventions: OfflineIntervention[];
}

const plain = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const compact = (text: string) => plain(text).replace(/[^a-z0-9]/g, '');

/** Recherche locale : tous les mots doivent être présents ; les références se cherchent aussi sans espaces ni tirets. */
export function searchLocal<T>(rows: T[], query: string, fields: (row: T) => (string | null)[], limit = 20): T[] {
  const words = plain(query).split(/\s+/).filter(Boolean);
  if (!words.length) return rows.slice(0, limit);
  const reference = compact(query);
  const found: T[] = [];
  for (const row of rows) {
    const values = fields(row).filter((v): v is string => !!v);
    const text = plain(values.join(' '));
    if (words.every((word) => text.includes(word)) || (reference.length >= 3 && values.some((v) => compact(v).includes(reference)))) found.push(row);
    if (found.length === limit) break;
  }
  return found;
}

/** Stock affiché : celui de la copie, corrigé des opérations de cet appareil que la copie ne contient pas encore. */
export function localStock(products: OfflineProduct[], waiting: OfflineOperation[]): Map<string, number> {
  const stock = new Map(products.map((p) => [p.id, p.available]));
  const move = (id: string, quantity: number) => {
    const current = stock.get(id);
    if (current !== undefined) stock.set(id, current + quantity);
  };
  for (const operation of waiting) {
    if (operation.type === 'stock') move(operation.payload.variantId, operation.payload.quantity);
    if (operation.type === 'sale') for (const line of operation.payload.lines) move(line.variantId, -line.quantity);
  }
  return stock;
}

/** Interventions telles que les laissent les opérations en attente de cet appareil. */
export function localInterventions(interventions: OfflineIntervention[], waiting: OfflineOperation[]): OfflineIntervention[] {
  const byId = new Map(interventions.map((i) => [i.id, i]));
  for (const operation of waiting) {
    if (operation.type !== 'intervention.phase' && operation.type !== 'intervention.task') continue;
    const current = byId.get(operation.payload.interventionId);
    if (!current) continue;
    if (operation.type === 'intervention.phase') {
      byId.set(current.id, { ...current, phase: operation.payload.to });
    } else {
      const { taskId, status } = operation.payload;
      byId.set(current.id, { ...current, tasks: current.tasks.map((t) => (t.id === taskId ? { ...t, status } : t)) });
    }
  }
  return [...byId.values()];
}
