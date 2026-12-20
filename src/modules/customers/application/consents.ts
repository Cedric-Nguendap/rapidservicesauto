import 'server-only';
import { and, desc, eq, sql } from 'drizzle-orm';
import { getEnv } from '@/platform/config/env';
import { getDb, type Executor } from '@/platform/db/client';
import { checkToken, deriveToken } from '@/platform/security/derive';
import { consentRecords, customers } from '../infra/schema';

export type ConsentPurpose = 'terms' | 'privacy' | 'marketing_email' | 'marketing_sms' | 'marketing_whatsapp';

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

/* ---------- Audience marketing (envois groupés) ---------- */

/** Clients dont le DERNIER choix enregistré accepte les e-mails commerciaux, avec une adresse, non anonymisés. */
const emailAudience = sql`
  from ${customers} c
  join lateral (
    select r.granted from ${consentRecords} r
    where r.customer_id = c.id and r.purpose = 'marketing_email' order by r.id desc limit 1
  ) latest on true
  where latest.granted and c.anonymized_at is null and c.email is not null and c.email not like '%.invalid'`;

export async function countEmailAudience(): Promise<number> {
  const result = await getDb().execute<{ n: number }>(sql`select count(*)::int as n ${emailAudience}`);
  return result.rows[0]?.n ?? 0;
}

/** Page suivante de l'audience, triée par identifiant (reprise possible après interruption). */
export async function emailAudiencePage(afterId: string | null, limit: number): Promise<{ id: string; name: string; email: string }[]> {
  const result = await getDb().execute<{ id: string; name: string; email: string }>(
    sql`select c.id, c.name, c.email ${emailAudience} ${afterId ? sql`and c.id > ${afterId}` : sql``} order by c.id limit ${limit}`,
  );
  return result.rows;
}

/* ---------- Préférences de communication et désabonnement ---------- */

export const MARKETING_CHANNELS = ['email', 'sms', 'whatsapp'] as const;
export type MarketingChannel = (typeof MARKETING_CHANNELS)[number];
const purposeOf = (channel: MarketingChannel) => `marketing_${channel}` as const;

/** Dernier choix enregistré du client pour les messages commerciaux de ce canal. */
export const hasMarketingConsent = (customerId: string, channel: MarketingChannel) => hasConsent(customerId, purposeOf(channel));

export async function getMarketingPreferences(customerId: string, executor: Executor = getDb()) {
  // Successif : l'exécuteur peut être une transaction (une seule connexion).
  const email = await hasConsent(customerId, 'marketing_email', executor);
  const sms = await hasConsent(customerId, 'marketing_sms', executor);
  const whatsapp = await hasConsent(customerId, 'marketing_whatsapp', executor);
  return { email, sms, whatsapp };
}

/** N'ajoute au registre que les choix qui changent : l'historique reste lisible. */
export async function setMarketingPreferences(customerId: string, wanted: Partial<Record<MarketingChannel, boolean>>, source: string) {
  await getDb().transaction(async (tx) => {
    const current = await getMarketingPreferences(customerId, tx);
    const changes: Partial<Record<ConsentPurpose, boolean>> = {};
    for (const channel of MARKETING_CHANNELS) if (wanted[channel] !== undefined && current[channel] !== wanted[channel]) changes[purposeOf(channel)] = wanted[channel];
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
