import { describe, expect, it } from 'vitest';
import { customerContact, customerLabel, resolveCustomerName } from './identity';

describe('identité des clients', () => {
  it('particulier : nom et prénom obligatoires, pas de raison sociale', () => {
    expect(resolveCustomerName({ type: 'individual', name: 'Awa Ndong', companyName: 'Ignorée' })).toEqual({ name: 'Awa Ndong', companyName: null });
    expect(resolveCustomerName({ type: 'individual', name: null, companyName: null })).toEqual({ error: { field: 'name', message: 'Nom et prénom obligatoires' } });
  });

  it('professionnel : raison sociale obligatoire, contact facultatif', () => {
    expect(resolveCustomerName({ type: 'business', name: null, companyName: 'Transports Okoumé' })).toEqual({ name: 'Transports Okoumé', companyName: 'Transports Okoumé' });
    expect(resolveCustomerName({ type: 'business', name: 'Jean Mba', companyName: 'Transports Okoumé' })).toEqual({ name: 'Jean Mba', companyName: 'Transports Okoumé' });
    expect(resolveCustomerName({ type: 'business', name: 'Jean Mba', companyName: null })).toEqual({ error: { field: 'companyName', message: 'Raison sociale obligatoire' } });
  });

  it('affiche la raison sociale et le contact d’un professionnel', () => {
    const pro = { type: 'business' as const, name: 'Jean Mba', companyName: 'Transports Okoumé' };
    expect(customerLabel(pro)).toBe('Transports Okoumé');
    expect(customerContact(pro)).toBe('Jean Mba');
    expect(customerContact({ ...pro, name: 'Transports Okoumé' })).toBeNull();
    expect(customerLabel({ type: 'individual', name: 'Awa Ndong', companyName: null })).toBe('Awa Ndong');
  });
});
