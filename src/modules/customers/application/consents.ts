import 'server-only';
import { and, desc, eq } from 'drizzle-orm';
import { getEnv } from '@/platform/config/env';
import { getDb, type Executor } from '@/platform/db/client';
import { checkToken, deriveToken } from '@/platform/security/derive';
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

/* ---------- Préférences de communication et désabonnement ---------- */

export type MarketingChannel = 'email' | 'sms';
const purposeOf = (channel: MarketingChannel): ConsentPurpose => (channel === 'email' ? 'marketing_email' : 'marketing_sms');

export async function getMarketingPreferences(customerId: string, executor: Executor = getDb()) {
  // Successif : l'exécuteur peut être une transaction (une seule connexion).
  const email = await hasConsent(customerId, 'marketing_email', executor);
  const sms = await hasConsent(customerId, 'marketing_sms', executor);
  return { email, sms };
}

/** N'ajoute au registre que les choix qui changent : l'historique reste lisible. */
export async function setMarketingPreferences(customerId: string, wanted: Record<MarketingChannel, boolean>, source: string) {
  await getDb().transaction(async (tx) => {
    const current = await getMarketingPreferences(customerId, tx);
    const changes: Partial<Record<ConsentPurpose, boolean>> = {};
    for (const channel of ['email', 'sms'] as const) if (current[channel] !== wanted[channel]) changes[purposeOf(channel)] = wanted[channel];
    await recordConsents(tx, customerId, changes, source);
  });
}

const unsubscribePurpose = (channel: MarketingChannel) => `unsubscribe:${channel}`;

/** Lien de désabonnement sans connexion, signé : à placer dans chaque message marketing. */
export function unsubscribeUrl(customerId: string, channel: MarketingChannel): string {
  const params = new URLSearchParams({ c: customerId, canal: channel, t: deriveToken(unsubscribePurpose(channel), customerId) });
  return `${getEnv().APP_URL}/desabonnement?${params}`;
}

export const isValidUnsubscribe = (customerId: string, channel: MarketingChannel, token: string | undefined) =>
  checkToken(unsubscribePurpose(channel), customerId, token);

export async function unsubscribe(customerId: string, channel: MarketingChannel, token: string | undefined): Promise<boolean> {
  if (!isValidUnsubscribe(customerId, channel, token)) return false;
  const current = await getMarketingPreferences(customerId);
  if (current[channel]) await recordConsents(getDb(), customerId, { [purposeOf(channel)]: false }, 'unsubscribe_link');
  return true;
}
