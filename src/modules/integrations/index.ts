import 'server-only';
import { INTEGRATIONS, listIntegrations, saveIntegration, type IntegrationCode } from '@/platform/integrations';
import { requirePermission, toAuditActor, type Actor } from '@/platform/rbac';
import { checkIntegration } from './application/check';

export { INTEGRATIONS, INTEGRATION_CODES, isIntegrationCode, type IntegrationCode, type IntegrationView } from '@/platform/integrations';
export { PAWAPAY_URLS, isSecretField, type IntegrationDefinition, type IntegrationField } from '@/platform/integrations/definitions';

/** Services externes et leur état (Paramètres › Intégrations). */
export async function getIntegrationsForAdmin(actor: Actor) {
  requirePermission(actor, 'settings.read');
  return listIntegrations();
}

export async function updateIntegration(actor: Actor, code: IntegrationCode, input: { driver: string; values: Record<string, string | boolean | undefined> }) {
  requirePermission(actor, 'settings.manage');
  await saveIntegration(code, input, toAuditActor(actor));
}

/** Essai réel du service avec la configuration enregistrée. */
export async function testIntegration(actor: Actor, code: IntegrationCode, input: { to?: string | null }): Promise<string> {
  requirePermission(actor, 'settings.manage');
  return checkIntegration(code, input);
}

export const integrationTitle = (code: IntegrationCode) => INTEGRATIONS[code].title;
