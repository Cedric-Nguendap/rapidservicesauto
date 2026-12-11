import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, pgEnum, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { amount, createdAt, id, updatedAt } from '@/platform/db/columns';

/** Zone de livraison : un ensemble de quartiers ou de communes desservis au même tarif. */
export const deliveryZones = pgTable('delivery_zones', {
  id: id(),
  name: text().notNull().unique(),
  description: text(),
  /** Quartiers ou communes couverts, affichés au client pour l'aider à choisir. */
  areas: text(),
  isActive: boolean().notNull().default(true),
  position: integer().notNull().default(0),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const rateRuleType = pgEnum('delivery_rate_rule_type', ['flat', 'by_weight', 'by_order_amount']);

/** Règle de tarif d'une zone. La règle applicable de plus haute priorité l'emporte. */
export const deliveryRateRules = pgTable(
  'delivery_rate_rules',
  {
    id: id(),
    zoneId: uuid().notNull().references(() => deliveryZones.id, { onDelete: 'cascade' }),
    ruleType: rateRuleType().notNull(),
    minWeightG: integer(),
    maxWeightG: integer(),
    minAmount: amount(),
    maxAmount: amount(),
    fee: amount().notNull(),
    /** Livraison offerte à partir de ce montant d'achat. */
    freeAboveAmount: amount(),
    priority: integer().notNull().default(0),
    isActive: boolean().notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [index('delivery_rate_rules_zone_idx').on(t.zoneId), check('delivery_rate_rules_fee_check', sql`${t.fee} >= 0`)],
);
