import { describe, expect, it, vi } from 'vitest';
import { customerMessage, FakeGateway, PawapayGateway } from './index';

const gateway = (respond: (url: string, init?: RequestInit) => Response) => {
  const fetchFn = vi.fn<typeof fetch>(async (url, init) => respond(String(url), init));
  return { fetchFn, gw: new PawapayGateway({ baseUrl: 'https://api.sandbox.pawapay.io/', token: 'jeton' }, fetchFn) };
};

describe('PawapayGateway', () => {
  it('initie un dépôt au format v2 avec le jeton et un montant en texte', async () => {
    const { fetchFn, gw } = gateway(() => Response.json({ depositId: 'd', status: 'ACCEPTED' }));
    const result = await gw.initiateDeposit({ depositId: 'd', amount: 21_000n, currency: 'XAF', msisdn: '24174345678', operator: 'AIRTEL_GAB', reference: 'CMD-2026-000001' });
    expect(result).toEqual({ outcome: 'accepted' });
    const [url, init] = fetchFn.mock.calls[0]!;
    expect(url).toBe('https://api.sandbox.pawapay.io/v2/deposits');
    expect((init!.headers as Record<string, string>).Authorization).toBe('Bearer jeton');
    const body = JSON.parse(String(init!.body));
    expect(body).toMatchObject({ amount: '21000', currency: 'XAF', payer: { type: 'MMO', accountDetails: { provider: 'AIRTEL_GAB', phoneNumber: '24174345678' } } });
    expect(body.customerMessage).toMatch(/^[A-Za-z0-9 ]{4,22}$/);
  });

  it('distingue un refus métier d’une erreur serveur', async () => {
    const refused = gateway(() => Response.json({ status: 'REJECTED', failureReason: { failureCode: 'INVALID_PHONE_NUMBER' } }, { status: 400 }));
    expect(await refused.gw.initiateDeposit({ depositId: 'd', amount: 1n, currency: 'XAF', msisdn: '1', operator: 'X', reference: 'R' }))
      .toMatchObject({ outcome: 'rejected', failureCode: 'INVALID_PHONE_NUMBER' });
    const down = gateway(() => Response.json({ failureReason: { failureCode: 'UNKNOWN_ERROR' } }, { status: 500 }));
    await expect(down.gw.initiateDeposit({ depositId: 'd', amount: 1n, currency: 'XAF', msisdn: '1', operator: 'X', reference: 'R' })).rejects.toThrow(/500/);
  });

  it('lit le statut d’un dépôt et ses échecs', async () => {
    const { gw } = gateway((url) => (url.endsWith('/inconnu')
      ? Response.json({ status: 'NOT_FOUND' })
      : Response.json({ status: 'FOUND', data: { status: 'FAILED', amount: '15', currency: 'XAF', failureReason: { failureCode: 'INSUFFICIENT_BALANCE', failureMessage: 'x' } } })));
    expect(await gw.checkDeposit('inconnu')).toEqual({ found: false });
    expect(await gw.checkDeposit('abc')).toMatchObject({ found: true, state: 'failed', failureCode: 'INSUFFICIENT_BALANCE' });
  });

  it('lit les opérateurs de la configuration active', async () => {
    const { gw } = gateway(() => Response.json({ countries: [{ country: 'GAB', providers: [
      { provider: 'AIRTEL_GAB', nameDisplayedToCustomer: 'Airtel Money', currencies: [{ currency: 'XAF', operationTypes: { DEPOSIT: { status: 'OPERATIONAL', minTransactionLimit: '100', maxTransactionLimit: '1000000' } } }] },
      { provider: 'MOOV_GAB', displayName: 'Moov', currencies: [{ currency: 'XAF', operationTypes: { DEPOSIT: { status: 'CLOSED', minAmount: '50' } } }] },
    ] }] }));
    expect(await gw.operators('GAB', 'XAF')).toEqual([
      { code: 'AIRTEL_GAB', name: 'Airtel Money', status: 'OPERATIONAL', minAmount: '100', maxAmount: '1000000' },
      { code: 'MOOV_GAB', name: 'Moov', status: 'CLOSED', minAmount: '50', maxAmount: null },
    ]);
  });
});

describe('passerelle de développement', () => {
  it('reproduit les numéros de test du bac à sable', async () => {
    const fake = new FakeGateway();
    expect((await fake.checkDeposit('x', { msisdn: '24174345048', amount: 10n })).failureCode).toBe('INSUFFICIENT_BALANCE');
    expect((await fake.checkDeposit('x', { msisdn: '24174345128', amount: 10n })).state).toBe('pending');
    expect((await fake.checkDeposit('x', { msisdn: '24174345678', amount: 10n })).state).toBe('completed');
    expect(await fake.predictOperator('24166123456')).toBe('MOOV_GAB');
    expect(customerMessage('CMD-2026-000123')).toBe('RSA CMD 2026 000123');
  });
});
