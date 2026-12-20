import { createHmac, timingSafeEqual } from 'node:crypto';

/** Écart toléré entre l'horloge de NufiSend et la nôtre : au-delà, l'appel est considéré comme rejoué. */
const TOLERANCE_SECONDS = 300;

/** Vérifie `X-NufiSend-Signature: t=<secondes>,v1=<hmac>` sur le corps BRUT de la requête. */
export function isSignedByNufiSend(rawBody: string, header: string | null, secret: string, now = Date.now()): boolean {
  const match = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(header ?? '');
  if (!match || Math.abs(now / 1000 - Number(match[1])) > TOLERANCE_SECONDS) return false;
  const expected = createHmac('sha256', secret).update(`${match[1]}.${rawBody}`).digest('hex');
  return timingSafeEqual(Buffer.from(match[2]!), Buffer.from(expected));
}
