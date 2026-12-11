import { boolean, index, integer, pgEnum, pgTable, text, unique, uuid } from 'drizzle-orm/pg-core';
import { createdAt, id, updatedAt } from '@/platform/db/columns';

export const fuelType = pgEnum('fuel_type', ['petrol', 'diesel', 'hybrid', 'electric', 'lpg', 'other']);

export const vehicleMakes = pgTable('vehicle_makes', {
  id: id(),
  name: text().notNull(),
  slug: text().notNull().unique(),
  isActive: boolean().notNull().default(true),
  position: integer().notNull().default(0),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const vehicleModels = pgTable(
  'vehicle_models',
  {
    id: id(),
    makeId: uuid().notNull().references(() => vehicleMakes.id),
    name: text().notNull(),
    slug: text().notNull(),
    isActive: boolean().notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique().on(t.makeId, t.slug)],
);

export const vehicleEngines = pgTable(
  'vehicle_engines',
  {
    id: id(),
    modelId: uuid().notNull().references(() => vehicleModels.id),
    label: text().notNull(),
    yearFrom: integer().notNull(),
    yearTo: integer(),
    fuel: fuelType(),
    displacementCc: integer(),
    engineCode: text(),
    isActive: boolean().notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('vehicle_engines_model_idx').on(t.modelId, t.yearFrom), unique().on(t.modelId, t.label, t.yearFrom)],
);
