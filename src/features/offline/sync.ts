/** Échanges entre l'appareil et le serveur pour le mode hors ligne. */
import type { OfflineSnapshot, OperationResult } from '@/modules/offline/domain/operations';
import { forgetOldOperations, listOperations, recordResults, saveSnapshot, type OpenVault } from './vault';

export const OFFLINE_APP_URL = '/admin-hors-ligne';
const BATCH = 50;

/** Serveur injoignable : pas d'Internet, ou application en cours de redémarrage derrière le proxy. */
export class UnreachableError extends Error {}
/** Le serveur a répondu mais refuse l'échange (session expirée, autre compte connecté, droits). */
export class RefusedError extends Error {
  constructor(message: string, readonly needsSignIn: boolean) {
    super(message);
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(60_000), ...init });
  } catch {
    throw new UnreachableError();
  }
  if (response.status >= 502 && response.status <= 504) throw new UnreachableError();
  const body = await response.json().catch(() => null) as (T & { message?: string }) | null;
  if (!response.ok || !body) throw new RefusedError(body?.message ?? 'Réponse inattendue du serveur.', response.status === 401 || response.status === 403 || response.status === 409);
  return body;
}

export const fetchSnapshot = () => request<OfflineSnapshot>('/api/admin/hors-ligne/donnees');

/** Met à jour la copie de la personne connectée. Sans effet si elle n'a pas activé le mode hors ligne ici. */
export async function refreshSnapshot(userId: string): Promise<void> {
  const requestedAt = Date.now();
  const snapshot = await fetchSnapshot();
  if (snapshot.user.id !== userId) throw new RefusedError('Une autre personne est connectée. Reconnectez-vous avec votre compte.', true);
  await saveSnapshot(snapshot, requestedAt);
}

/**
 * Envoie les saisies en attente, puis met la copie à jour. Les saisies refusées sont renvoyées aussi : le serveur ne les
 * applique pas deux fois, il répond si elles ont été traitées entre-temps.
 */
export function synchronize(open: OpenVault): Promise<void> {
  // Un seul envoi à la fois, même avec plusieurs onglets.
  return navigator.locks.request(`rsa-hors-ligne-${open.userId}`, async () => {
    const waiting = (await listOperations(open)).filter((e) => e.status === 'pending' || e.status === 'conflict').reverse();
    for (let i = 0; i < waiting.length; i += BATCH) {
      const operations = waiting.slice(i, i + BATCH).map((e) => e.operation);
      const { results } = await request<{ results: OperationResult[] }>('/api/admin/hors-ligne/synchroniser', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId: open.userId, operations }),
      });
      await recordResults(results);
    }
    await refreshSnapshot(open.userId);
    await forgetOldOperations(open.userId);
  });
}

/** Demande au service worker de conserver (ou de mettre à jour) l'application hors ligne elle-même. */
export async function storeOfflineApp(): Promise<void> {
  await navigator.serviceWorker.register('/admin-sw.js', { scope: '/admin' });
  const { active } = await navigator.serviceWorker.ready;
  await new Promise<void>((resolve, reject) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => reject(new UnreachableError()), 60_000);
    channel.port1.onmessage = (event: MessageEvent<{ ok: boolean }>) => {
      clearTimeout(timer);
      if (event.data.ok) resolve();
      else reject(new UnreachableError());
    };
    active!.postMessage({ type: 'rsa:hors-ligne' }, [channel.port2]);
  });
}
