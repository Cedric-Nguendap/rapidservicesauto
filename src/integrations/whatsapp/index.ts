import 'server-only';
import { writeToOutbox } from '@/integrations/fake-outbox';
import { getIntegration } from '@/platform/integrations';
import { NufiSendProvider } from './nufisend';
import type { WhatsAppProvider } from './types';

export { NufiSendProvider, WhatsAppProviderError } from './nufisend';
export { isSignedByNufiSend } from './signature';
export { samplePdf } from './sample-pdf';
export type * from './types';

/** Hors production, sans clé : modèles approuvés d'office, messages écrits dans le dossier local. */
const simulationProvider: WhatsAppProvider = {
  code: 'simulation',
  account: async () => ({ status: 'connected', phone: null, name: 'Simulation', quality: null }),
  listTemplates: async () => null,
  createTemplate: async (input) => ({ status: 'APPROVED', category: input.category, rejectedReason: null }),
  updateTemplate: async (input) => ({ status: 'APPROVED', category: input.category, rejectedReason: null }),
  uploadFile: async ({ filename }) => `simulation:${filename}`,
  send: async (message) => ({ providerMessageId: await writeToOutbox('whatsapp', message) }),
  listWebhooks: async () => [],
  createWebhook: async () => ({ id: 'simulation', secret: 'simulation' }),
  enableWebhook: async () => {},
  deleteWebhook: async () => {},
};

/** Fournisseur WhatsApp configuré dans le back-office ; `null` si le canal n'est pas configuré. */
export async function getWhatsAppProvider(): Promise<WhatsAppProvider | null> {
  const config = await getIntegration('whatsapp');
  if (config.driver === 'nufisend') return new NufiSendProvider(config.apiKey);
  return config.driver === 'simulation' ? simulationProvider : null;
}
