import { sql } from 'drizzle-orm';
import { bigserial, boolean, check, date, index, integer, pgEnum, pgTable, primaryKey, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { customers, customerVehicles } from '@/modules/customers/infra/schema';
import { appointments, garageServices } from '@/modules/garage/infra/schema';
import { users } from '@/modules/identity/infra/schema';
import { mediaAssets } from '@/modules/media/infra/schema';
import { quoteRevisions, quotes } from '@/modules/quotes/infra/schema';
import { productVariants } from '@/modules/catalog/infra/schema';
import { amount, at, createdAt, id, updatedAt } from '@/platform/db/columns';
import { MAINTENANCE_STATUSES } from '../domain/maintenance';

/** Phases système (décision A2) : elles portent les règles ; les libellés client en découlent. */
export const interventionPhase = pgEnum('intervention_phase', [
  'intake', 'diagnosis', 'awaiting_approval', 'awaiting_parts', 'in_progress', 'done', 'ready', 'released', 'cancelled',
]);
export const assignmentRole = pgEnum('intervention_assignment_role', ['lead', 'assistant']);
export const taskStatus = pgEnum('intervention_task_status', ['todo', 'in_progress', 'done', 'cancelled']);
export const noteVisibility = pgEnum('intervention_note_visibility', ['internal', 'customer']);
export const mediaPhase = pgEnum('intervention_media_phase', ['before', 'during', 'after', 'diagnosis']);
export const partStatus = pgEnum('intervention_part_status', ['planned', 'reserved', 'consumed', 'returned', 'cancelled']);

export const interventions = pgTable('interventions', {
  id: id(),
  number: text().notNull().unique(),
  customerId: uuid().notNull().references(() => customers.id),
  customerVehicleId: uuid().references(() => customerVehicles.id),
  vehicleText: text(),
  /** Numéro du bon de commande remis par le client (professionnels), repris sur la facture. */
  purchaseOrderNumber: text(),
  contactName: text().notNull(),
  contactPhone: text(),
  contactEmail: text(),
  appointmentId: uuid().references(() => appointments.id).unique(),
  quoteId: uuid().references(() => quotes.id).unique(),
  acceptedRevisionId: uuid().references(() => quoteRevisions.id),
  phase: interventionPhase().notNull().default('intake'),
  mileageIn: integer(),
  checkedInAt: at().notNull().defaultNow(),
  estimatedCompletionAt: at(),
  completedAt: at(),
  releasedAt: at(),
  /** Restitution sans facture : motif obligatoire, tracé (décision §4.4). */
  releaseOverride: text(),
  reportedProblem: text().notNull(),
  diagnosis: text(),
  workToDo: text(),
  observations: text(),
  internalNotes: text(),
  createdBy: uuid().references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index('interventions_phase_idx').on(t.phase),
  index('interventions_customer_idx').on(t.customerId),
  check('interventions_mileage_chk', sql`${t.mileageIn} IS NULL OR ${t.mileageIn} >= 0`),
]);

export const interventionAssignments = pgTable('intervention_assignments', {
  interventionId: uuid().notNull().references(() => interventions.id, { onDelete: 'cascade' }),
  mechanicUserId: uuid().notNull().references(() => users.id),
  role: assignmentRole().notNull().default('assistant'),
  assignedBy: uuid().references(() => users.id),
  assignedAt: createdAt(),
}, (t) => [
  primaryKey({ columns: [t.interventionId, t.mechanicUserId] }),
  index('intervention_assignments_user_idx').on(t.mechanicUserId),
  // Un seul responsable par intervention.
  uniqueIndex('intervention_assignments_lead_uq').on(t.interventionId).where(sql`${t.role} = 'lead'`),
]);

export const interventionTasks = pgTable('intervention_tasks', {
  id: id(),
  interventionId: uuid().notNull().references(() => interventions.id, { onDelete: 'cascade' }),
  serviceId: uuid().references(() => garageServices.id),
  description: text().notNull(),
  status: taskStatus().notNull().default('todo'),
  position: integer().notNull().default(0),
  completedAt: at(),
  completedBy: uuid().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [index('intervention_tasks_intervention_idx').on(t.interventionId, t.position)]);

/** Temps passé : un chronomètre en cours au plus par mécanicien. */
export const interventionTimeEntries = pgTable('intervention_time_entries', {
  id: id(),
  interventionId: uuid().notNull().references(() => interventions.id, { onDelete: 'cascade' }),
  mechanicUserId: uuid().notNull().references(() => users.id),
  startedAt: at().notNull(),
  endedAt: at(),
  durationMinutes: integer(),
  note: text(),
}, (t) => [
  index('intervention_time_entries_intervention_idx').on(t.interventionId),
  uniqueIndex('intervention_time_entries_running_uq').on(t.mechanicUserId).where(sql`${t.endedAt} IS NULL`),
  check('intervention_time_entries_range_chk', sql`${t.endedAt} IS NULL OR ${t.endedAt} >= ${t.startedAt}`),
]);

export const interventionNotes = pgTable('intervention_notes', {
  id: id(),
  interventionId: uuid().notNull().references(() => interventions.id, { onDelete: 'cascade' }),
  authorId: uuid().references(() => users.id),
  body: text().notNull(),
  visibility: noteVisibility().notNull().default('internal'),
  createdAt: createdAt(),
}, (t) => [index('intervention_notes_intervention_idx').on(t.interventionId)]);

export const interventionMedia = pgTable('intervention_media', {
  id: id(),
  interventionId: uuid().notNull().references(() => interventions.id, { onDelete: 'cascade' }),
  mediaId: uuid().notNull().references(() => mediaAssets.id),
  phase: mediaPhase().notNull(),
  caption: text(),
  visibleToCustomer: boolean().notNull().default(false),
  uploadedBy: uuid().references(() => users.id),
  createdAt: createdAt(),
}, (t) => [index('intervention_media_intervention_idx').on(t.interventionId)]);

export const interventionPhaseHistory = pgTable('intervention_phase_history', {
  id: bigserial({ mode: 'number' }).primaryKey(),
  interventionId: uuid().notNull().references(() => interventions.id, { onDelete: 'cascade' }),
  fromPhase: interventionPhase(),
  toPhase: interventionPhase().notNull(),
  changedBy: uuid().references(() => users.id),
  note: text(),
  createdAt: createdAt(),
}, (t) => [index('intervention_phase_history_idx').on(t.interventionId)]);

/**
 * Pièces de l'intervention. Article du catalogue : réservé puis sorti du stock (clé d'idempotence
 * `intervention_part:<id>:out`, jamais deux sorties). Pièce hors catalogue : sans effet sur le stock.
 */
export const interventionParts = pgTable('intervention_parts', {
  id: id(),
  interventionId: uuid().notNull().references(() => interventions.id, { onDelete: 'cascade' }),
  variantId: uuid().references(() => productVariants.id),
  description: text().notNull(),
  sku: text(),
  quantity: integer().notNull(),
  status: partStatus().notNull().default('planned'),
  /** Prix facturé hors taxes (celui du devis accepté, sinon le prix de vente au moment de l'ajout). */
  unitPrice: amount().notNull(),
  unitCost: amount(),
  addedBy: uuid().references(() => users.id),
  consumedBy: uuid().references(() => users.id),
  consumedAt: at(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index('intervention_parts_intervention_idx').on(t.interventionId),
  check('intervention_parts_quantity_chk', sql`${t.quantity} > 0`),
  check('intervention_parts_price_chk', sql`${t.unitPrice} >= 0`),
]);

export const maintenanceStatus = pgEnum('maintenance_status', MAINTENANCE_STATUSES);

/**
 * Entretien à prévoir sur un véhicule client (vidange, courroie…), planifié par l'atelier.
 * Un rappel part avant l'échéance (paramètre `marketing.maintenance_reminder_days`), avec le consentement du client.
 */
export const maintenanceReminders = pgTable('maintenance_reminders', {
  id: id(),
  customerVehicleId: uuid().notNull().references(() => customerVehicles.id),
  customerId: uuid().notNull().references(() => customers.id),
  task: text().notNull(),
  dueDate: date().notNull(),
  dueMileage: integer(),
  status: maintenanceStatus().notNull().default('planned'),
  /** Intervention au cours de laquelle l'échéance a été fixée. */
  interventionId: uuid().references(() => interventions.id),
  remindedAt: at(),
  createdBy: uuid().references(() => users.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index('maintenance_reminders_vehicle_idx').on(t.customerVehicleId),
  index('maintenance_reminders_due_idx').on(t.dueDate).where(sql`${t.status} = 'planned'`),
  check('maintenance_reminders_mileage_chk', sql`${t.dueMileage} is null or ${t.dueMileage} > 0`),
]);