import 'server-only';
import { writeToOutbox } from '@/integrations/fake-outbox';
import { getEnv } from '@/platform/config/env';

export interface SmsProvider {
  readonly code: string;
  send(message: { to: string; body: string }): Promise<{ providerMessageId: string }>;
}

/** Twilio via son API REST (aucune dépendance au SDK). */
export class TwilioProvider implements SmsProvider {
  readonly code = 'twilio';
  constructor(
    private readonly config: { accountSid: string; authToken: string; from: string },
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async send({ to, body }: { to: string; body: string }) {
    const { accountSid, authToken, from } = this.config;
    // Un identifiant MG… désigne un « Messaging Service » ; sinon numéro ou expéditeur alphanumérique.
    const sender: Record<string, string> = from.startsWith('MG') ? { MessagingServiceSid: from } : { From: from };
    const response = await this.fetchFn(
      `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({ To: to, Body: body, ...sender }),
        signal: AbortSignal.timeout(15_000),
      },
    );
    const payload = (await response.json().catch(() => ({}))) as { sid?: string; code?: number; message?: string };
    if (!response.ok || !payload.sid) {
      throw new Error(`Twilio ${response.status} (${payload.code ?? '?'}) : ${payload.message ?? 'erreur inconnue'}`);
    }
    return { providerMessageId: payload.sid };
  }
}

const fakeProvider: SmsProvider = {
  code: 'fake',
  send: async (message) => ({ providerMessageId: await writeToOutbox('sms', message) }),
};

let cached: SmsProvider | undefined;
export function getSmsProvider(): SmsProvider {
  if (!cached) {
    const env = getEnv();
    cached =
      env.SMS_DRIVER === 'twilio'
        ? new TwilioProvider({ accountSid: env.TWILIO_ACCOUNT_SID!, authToken: env.TWILIO_AUTH_TOKEN!, from: env.TWILIO_FROM! })
        : fakeProvider;
  }
  return cached;
}
