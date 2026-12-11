import { describe, expect, it } from 'vitest';
import { redact } from './index';

describe('redact', () => {
  it('masque les clés sensibles à toute profondeur', () => {
    const output = redact({
      user: 'jean',
      password: 'secret',
      nested: { apiKey: 'k', authorization: 'Bearer x', list: [{ token: 't', ok: 1 }] },
      payerMsisdn: '24107000000',
    }) as Record<string, unknown>;

    expect(output.user).toBe('jean');
    expect(output.password).toBe('[masqué]');
    expect(output.payerMsisdn).toBe('[masqué]');
    expect(output.nested).toEqual({
      apiKey: '[masqué]',
      authorization: '[masqué]',
      list: [{ token: '[masqué]', ok: 1 }],
    });
  });

  it('sérialise les bigint et les erreurs', () => {
    expect(redact({ amount: 26100n })).toEqual({ amount: '26100' });
    const output = redact({ error: new Error('boom') }) as { error: { message: string } };
    expect(output.error.message).toBe('boom');
  });
});
