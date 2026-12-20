import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { NufiSendProvider, WhatsAppProviderError } from './nufisend';
import { samplePdf } from './sample-pdf';
import { isSignedByNufiSend } from './signature';

const provider = (reply: () => Response) => {
  const fetchFn = vi.fn<typeof fetch>(async () => reply());
  return { fetchFn, api: new NufiSendProvider('nfs_org_test', fetchFn) };
};
const message = {
  title: 'Commande', to: '+24177000000', template: { name: 'rsa_order_ready', language: 'fr' }, variables: ['Awa', 'CMD-1'],
  headerVariable: null, urlVariable: 'commande/CMD-1?t=x', fileId: 'f1', reference: 'notif-1:1',
};

describe('NufiSendProvider', () => {
  it('envoie un modèle avec une clé anti-doublon', async () => {
    const { api, fetchFn } = provider(() => Response.json({ statusCode: 200, data: { _id: 'm1' } }));
    expect(await api.send(message)).toEqual({ providerMessageId: 'm1' });
    const [url, init] = fetchFn.mock.calls[0]!;
    expect(url).toBe('https://nufisend-api.ndewa-360.com/v1/messages/send');
    expect(init!.headers).toMatchObject({ 'X-API-Key': 'nfs_org_test', 'Idempotency-Key': 'notif-1:1' });
    expect(JSON.parse(String(init!.body))).toEqual({
      title: 'Commande', isSentToNow: true, template: { name: 'rsa_order_ready', language: 'fr' },
      recipients: [{ to: '+24177000000', variables: ['Awa', 'CMD-1'], reference: 'notif-1:1', fileId: 'f1', urlVariableValue: 'commande/CMD-1?t=x' }],
    });
  });

  it('distingue un refus définitif d’un incident passager', async () => {
    const refused = provider(() => Response.json({ error: 'Cloud/TemplateRequired', message: ['Modèle obligatoire.'] }, { status: 422 })).api.send(message);
    await expect(refused).rejects.toMatchObject({ code: 'Cloud/TemplateRequired', retryable: false, message: expect.stringContaining('Modèle obligatoire.') });
    await expect(provider(() => Response.json({}, { status: 429 })).api.send(message)).rejects.toMatchObject({ retryable: true });
    const offline = new NufiSendProvider('k', vi.fn<typeof fetch>(async () => { throw new Error('ECONNRESET'); }));
    await expect(offline.send(message)).rejects.toBeInstanceOf(WhatsAppProviderError);
    await expect(offline.send(message)).rejects.toMatchObject({ retryable: true });
  });

  it('refuse une clé personnelle', async () => {
    await expect(provider(() => Response.json({ data: { organization: null } })).api.account()).rejects.toThrow(/organisation/);
  });
});

describe('signature des webhooks', () => {
  const now = 1_900_000_000_000;
  const sign = (t: number, body: string) => `t=${t},v1=${createHmac('sha256', 's3cret').update(`${t}.${body}`).digest('hex')}`;
  it('n’accepte qu’un corps intact, signé et récent', () => {
    const header = sign(now / 1000, '{"a":1}');
    expect(isSignedByNufiSend('{"a":1}', header, 's3cret', now)).toBe(true);
    expect(isSignedByNufiSend('{"a":2}', header, 's3cret', now)).toBe(false);
    expect(isSignedByNufiSend('{"a":1}', header, 'autre', now)).toBe(false);
    expect(isSignedByNufiSend('{"a":1}', header, 's3cret', now + 301_000)).toBe(false);
    expect(isSignedByNufiSend('{"a":1}', null, 's3cret', now)).toBe(false);
  });
});

it('le document d’exemple est un PDF dont la table des objets est exacte', () => {
  const pdf = samplePdf().toString('latin1');
  expect(pdf.startsWith('%PDF-1.4')).toBe(true);
  expect(pdf.slice(Number(/startxref\n(\d+)/.exec(pdf)![1])).startsWith('xref')).toBe(true);
  const offsets = [...pdf.matchAll(/(\d{10}) 00000 n/g)].map((m) => Number(m[1]));
  offsets.forEach((o, i) => expect(pdf.slice(o).startsWith(`${i + 1} 0 obj`)).toBe(true));
});
