import 'server-only';
import { createHmac } from 'node:crypto';
import { getEnv } from '@/platform/config/env';
import { safeEqual } from './tokens';

/**
 * Codes et jetons dérivés du secret applicatif : rien n'est stocké en base, donc rien à voler.
 * Le même identifiant et le même usage donnent toujours le même code.
 */
const mac = (purpose: string, id: string) =>
  createHmac('sha256', getEnv().APP_SECRET).update(`${purpose}:${id}`).digest();

export function deriveCode(purpose: 'pickup' | 'handover', id: string): string {
  return (mac(purpose, id).readUInt32BE(0) % 1_000_000).toString().padStart(6, '0');
}

export function deriveToken(purpose: string, id: string): string {
  return mac(purpose, id).subarray(0, 18).toString('base64url');
}

export const checkToken = (purpose: string, id: string, token: string | undefined | null) =>
  !!token && safeEqual(deriveToken(purpose, id), token);
