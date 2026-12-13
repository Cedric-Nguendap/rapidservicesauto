import 'server-only';
import { createTransport, type Transporter } from 'nodemailer';
import { writeToOutbox } from '@/integrations/fake-outbox';
import { getIntegration, IntegrationDisabledError, type EmailConfig } from '@/platform/integrations';

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
}

/** Port e-mail : le métier ignore quel fournisseur envoie réellement le message. */
export interface EmailProvider {
  readonly code: string;
  send(message: EmailMessage): Promise<{ providerMessageId: string }>;
}

export class SmtpProvider implements EmailProvider {
  readonly code = 'smtp';
  private readonly transport: Transporter;
  constructor(private readonly config: Extract<EmailConfig, { driver: 'smtp' }>) {
    this.transport = createTransport({
      host: config.host,
      port: config.port,
      secure: config.secure,
      auth: config.user ? { user: config.user, pass: config.password } : undefined,
      connectionTimeout: 10_000,
      socketTimeout: 20_000,
    });
  }
  async send(message: EmailMessage) {
    const info = await this.transport.sendMail({ from: this.config.from, ...message });
    return { providerMessageId: String(info.messageId) };
  }
  /** Vérifie la connexion et l'authentification sans rien envoyer. */
  verify() {
    return this.transport.verify();
  }
}

/** Hors production, sans configuration : messages écrits dans le dossier local (consultables par l'équipe technique). */
const simulationProvider: EmailProvider = {
  code: 'simulation',
  send: async (message) => ({ providerMessageId: await writeToOutbox('email', message) }),
};

/** En production, sans configuration : aucun envoi, l'erreur est visible dans Administration › Notifications. */
const offProvider: EmailProvider = {
  code: 'off',
  send: async () => {
    throw new IntegrationDisabledError('E-mails non configurés (Paramètres › Intégrations).');
  },
};

let cached: { signature: string; provider: EmailProvider } | undefined;

/** Fournisseur e-mail configuré dans le back-office. */
export async function getEmailProvider(): Promise<EmailProvider> {
  const config = await getIntegration('email');
  if (config.driver !== 'smtp') return config.driver === 'simulation' ? simulationProvider : offProvider;
  const signature = JSON.stringify(config);
  if (cached?.signature !== signature) cached = { signature, provider: new SmtpProvider(config) };
  return cached.provider;
}
