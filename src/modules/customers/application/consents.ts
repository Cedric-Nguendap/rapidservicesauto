import 'server-only';
import { and, desc, eq } from 'drizzle-orm';
import { getDb, type Executor } from '@/platform/db/client';
import { consentRecords } from '../infra/schema';

export type ConsentPurpose = 'terms' | 'privacy' | 'marketing_email' | 'marketing_sms';

export async function recordConsents(executor: Executor, customerId: string, consents: Partial<Record<ConsentPurpose, boolean>>, source: string) {
  const rows = (Object.entries(consents) as [ConsentPurpose, boolean][]).map(([purpose, granted]) => ({ customerId, purpose, granted, source }));
  if (rows.length) await executor.insert(consentRecords).values(rows);
}

export async function hasConsent(customerId: string, purpose: ConsentPurpose, executor: Executor = getDb()): Promise<boolean> {
  const [row] = await executor
    .select({ granted: consentRecords.granted })
    .from(consentRecords)
    .where(and(eq(consentRecords.customerId, customerId), eq(consentRecords.purpose, purpose)))
    .orderBy(desc(consentRecords.id))
    .limit(1);
  return row?.granted ?? false;
}
