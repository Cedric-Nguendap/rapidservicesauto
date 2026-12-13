import 'server-only';
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { getEnv } from '@/platform/config/env';

/** Clé de chiffrement des secrets d'intégration, dérivée du secret applicatif (jamais stockée). */
const key = () => Buffer.from(hkdfSync('sha256', getEnv().APP_SECRET, 'rsa-integrations', 'integration-secrets:v1', 32));

export function encryptSecrets(values: Record<string, string>): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(values), 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString('base64url')).join('.');
}

/** Déchiffre ; renvoie un objet vide si le secret applicatif a changé ou si la valeur est altérée. */
export function decryptSecrets(payload: string | null | undefined): Record<string, string> {
  if (!payload) return {};
  try {
    const [iv, tag, data] = payload.split('.').map((part) => Buffer.from(part, 'base64url'));
    const decipher = createDecipheriv('aes-256-gcm', key(), iv!);
    decipher.setAuthTag(tag!);
    return JSON.parse(Buffer.concat([decipher.update(data!), decipher.final()]).toString('utf8')) as Record<string, string>;
  } catch {
    return {};
  }
}
