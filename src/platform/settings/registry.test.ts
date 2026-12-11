import { describe, expect, it } from 'vitest';
import { isSettingKey, settingsRegistry } from './registry';

describe('settingsRegistry', () => {
  it('ne fournit aucune valeur par défaut pour les paramètres métier à renseigner par l’entreprise', () => {
    for (const key of [
      'stock.online_payment_reservation_minutes',
      'stock.offline_payment_reservation_hours',
      'contact.whatsapp_number',
    ] as const) {
      expect('default' in settingsRegistry[key]).toBe(false);
    }
  });

  it('valide chaque valeur par défaut avec son propre schéma', () => {
    for (const definition of Object.values(settingsRegistry)) {
      if ('default' in definition) {
        expect(definition.schema.safeParse(definition.default).success).toBe(true);
      }
    }
  });

  it('garde au moins un moyen de paiement actif', () => {
    const schema = settingsRegistry['payment.methods'].schema;
    expect(
      schema.safeParse({ mobileMoneyOnline: false, cashAtCounter: false, cashOnDelivery: false }).success,
    ).toBe(false);
    expect(
      schema.safeParse({ mobileMoneyOnline: true, cashAtCounter: false, cashOnDelivery: false }).success,
    ).toBe(true);
  });

  it('exige un numéro WhatsApp au format international', () => {
    const schema = settingsRegistry['contact.whatsapp_number'].schema;
    expect(schema.safeParse('+24107000000').success).toBe(true);
    expect(schema.safeParse('07000000').success).toBe(false);
  });

  it('reconnaît les clés déclarées uniquement', () => {
    expect(isSettingKey('checkout.guest_enabled')).toBe(true);
    expect(isSettingKey('toString')).toBe(false);
    expect(isSettingKey('inconnu')).toBe(false);
  });
});
