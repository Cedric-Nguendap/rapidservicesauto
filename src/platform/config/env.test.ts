import { describe, expect, it } from 'vitest';
import { InvalidEnvironmentError, parseEnv } from './env';

const base = {
  APP_URL: 'http://localhost:3000',
  DATABASE_URL: 'postgres://rsa:rsa@localhost:5433/rsa',
  APP_SECRET: 'x'.repeat(40),
};

const productionComplete = {
  APP_ENV: 'production',
  APP_URL: 'https://www.exemple.ga',
  DATABASE_URL: 'postgres://rsa:secret@postgres:5432/rsa',
  APP_SECRET: 'x'.repeat(40),
  STORAGE_DRIVER: 'gcs',
  GCS_PUBLIC_BUCKET: 'public',
  GCS_PRIVATE_BUCKET: 'private',
  EMAIL_DRIVER: 'smtp',
  SMTP_HOST: 'smtp.exemple.ga',
  SMTP_PORT: '587',
  MAIL_FROM: 'RSA <no-reply@exemple.ga>',
  SMS_DRIVER: 'twilio',
  TWILIO_ACCOUNT_SID: 'AC_TEST',
  TWILIO_AUTH_TOKEN: 'token',
  TWILIO_FROM: 'RSA',
  PAYMENT_DRIVER: 'pawapay',
  PAWAPAY_BASE_URL: 'https://api.exemple.test',
  PAWAPAY_API_TOKEN: 'token',
};

describe('parseEnv', () => {
  it('accepte une configuration de développement minimale avec des adaptateurs fake', () => {
    const env = parseEnv(base);
    expect(env.APP_ENV).toBe('development');
    expect(env.STORAGE_DRIVER).toBe('fake');
    expect(env.DATABASE_POOL_MAX).toBe(10);
  });

  it('signale clairement les variables manquantes', () => {
    expect(() => parseEnv({})).toThrow(InvalidEnvironmentError);
    try {
      parseEnv({ APP_URL: 'pas-une-url' });
    } catch (error) {
      const issues = (error as InvalidEnvironmentError).issues.join('\n');
      expect(issues).toContain('APP_URL');
      expect(issues).toContain('DATABASE_URL');
    }
  });

  it('accepte une configuration de production complète', () => {
    expect(parseEnv(productionComplete).APP_ENV).toBe('production');
  });

  it('n’exige en production que la base, l’URL et le secret : les services se configurent dans le back-office', () => {
    const minimal = { APP_ENV: 'production', APP_URL: 'https://www.exemple.ga', APP_SECRET: 'x'.repeat(40), DATABASE_URL: 'postgres://u:p@db:5432/rsa' };
    expect(parseEnv(minimal).PAYMENT_DRIVER).toBe('fake');
  });

  it('exige https en production', () => {
    expect(() => parseEnv({ ...productionComplete, APP_URL: 'http://www.exemple.ga' })).toThrow(/https/);
  });

  it('laisse la double authentification facultative en production, activée par défaut', () => {
    expect(parseEnv(productionComplete).STAFF_MFA_REQUIRED).toBe(true);
    expect(parseEnv({ ...productionComplete, STAFF_MFA_REQUIRED: 'false' }).STAFF_MFA_REQUIRED).toBe(false);
  });

  it('exige les identifiants d’un adaptateur réel dès qu’il est activé', () => {
    expect(() => parseEnv({ ...base, EMAIL_DRIVER: 'smtp' })).toThrow(/SMTP_HOST/);
    expect(() => parseEnv({ ...base, PAYMENT_DRIVER: 'pawapay' })).toThrow(/PAWAPAY_API_TOKEN/);
  });

  it('traite une variable vide comme absente', () => {
    expect(parseEnv({ ...base, SMTP_HOST: '' }).SMTP_HOST).toBeUndefined();
  });
});
