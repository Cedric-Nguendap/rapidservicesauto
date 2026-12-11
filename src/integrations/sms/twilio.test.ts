import { describe, expect, it, vi } from 'vitest';
import { TwilioProvider } from './index';

const config = { accountSid: 'AC1', authToken: 'secret', from: 'RAPIDEAUTO' };

describe('TwilioProvider', () => {
  it('envoie le message et renvoie l’identifiant', async () => {
    const fetchFn = vi.fn<typeof fetch>(async () => Response.json({ sid: 'SM1' }, { status: 201 }));
    const result = await new TwilioProvider(config, fetchFn).send({ to: '+24177000000', body: 'Bonjour' });
    expect(result.providerMessageId).toBe('SM1');
    const [url, init] = fetchFn.mock.calls[0]!;
    expect(url).toContain('/Accounts/AC1/Messages.json');
    expect(String(init!.body)).toContain('From=RAPIDEAUTO');
  });
  it('signale une erreur du fournisseur au lieu d’un faux succès', async () => {
    const fetchFn = vi.fn<typeof fetch>(async () => Response.json({ code: 21211, message: 'Invalid To' }, { status: 400 }));
    await expect(new TwilioProvider(config, fetchFn).send({ to: 'x', body: 'y' })).rejects.toThrow(/21211/);
  });
});
