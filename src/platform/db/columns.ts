import { bigint, timestamp, uuid } from 'drizzle-orm/pg-core';
import { uuidv7 } from '@/platform/ids';

/** Clé primaire UUIDv7 générée par l'application (architecture §3.1). */
export const id = () => uuid().primaryKey().$defaultFn(() => uuidv7());

export const createdAt = () => timestamp({ withTimezone: true }).notNull().defaultNow();
export const updatedAt = () =>
  timestamp({ withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());
export const at = () => timestamp({ withTimezone: true });

/** Montant entier en unité mineure (XAF : 1 unité = 1 FCFA). */
export const amount = () => bigint({ mode: 'bigint' });
