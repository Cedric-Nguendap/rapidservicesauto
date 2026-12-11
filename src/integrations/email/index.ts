import 'server-only';
import { createTransport, type Transporter } from 'nodemailer';
import { writeToOutbox } from '@/integrations/fake-outbox';
import { getEnv } from '@/platform/config/env';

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

class SmtpProvider implements EmailProvider {
  readonly code = 'smtp';
  private readonly transport: Transporter;
  constructor(private readonly env = getEnv()) {
    this.transport = createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE ?? false,
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASSWORD } : undefined,
      connectionTimeout: 10_000,
      socketTimeout: 20_000,
    });
  }
  async send(message: EmailMessage) {
    const info = await this.transport.sendMail({ from: this.env.MAIL_FROM, ...message });
    return { providerMessageId: String(info.messageId) };
  }
}

const fakeProvider: EmailProvider = {
  code: 'fake',
  send: async (message) => ({ providerMessageId: await writeToOutbox('email', message) }),
};

let cached: EmailProvider | undefined;
export function getEmailProvider(): EmailProvider {
  cached ??= getEnv().EMAIL_DRIVER === 'smtp' ? new SmtpProvider() : fakeProvider;
  return cached;
}
