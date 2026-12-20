import { isSessionOpen } from '@/modules/identity';
import { getActor, getSessionUser, refreshActor } from '@/modules/identity/session';
import { canSeeAlert, countUnreadAlerts, lastReadAlertId, listAlerts, toStaffAlert } from '@/platform/alerts';
import { subscribeAlerts } from '@/platform/alerts/hub';
import { logger } from '@/platform/logger';
import type { Actor } from '@/platform/rbac';

export const dynamic = 'force-dynamic';

const HEARTBEAT_MS = 25_000;
/** Le flux est fermé régulièrement : le navigateur se reconnecte seul, ce qui revérifie la session. */
const MAX_LIFETIME_MS = 30 * 60_000;

const sameRights = (a: Actor, b: Actor) => a.permissions.size === b.permissions.size && [...a.permissions].every((p) => b.permissions.has(p));

/**
 * Flux temps réel des alertes du personnel (Server-Sent Events).
 * `init` : dernières alertes et nombre de non lues ; `alert` : chaque nouvelle alerte visible par l'utilisateur ;
 * `rights` : droits modifiés par un administrateur ; `signed-out` : session fermée à distance.
 * Session et droits sont relus avant chaque envoi : un écran resté ouvert suit aussitôt les changements.
 */
export async function GET(request: Request) {
  let actor = await getActor();
  const user = await getSessionUser();
  if (!user || !actor.isStaff) return new Response('Accès refusé', { status: 403 });
  const snapshot = async () => {
    const [alerts, unread, lastRead] = await Promise.all([listAlerts(actor, { limit: 20 }), countUnreadAlerts(actor), lastReadAlertId(actor)]);
    return { alerts, unread, lastRead };
  };
  const initial = await snapshot();

  const encoder = new TextEncoder();
  let cleanup = () => {};
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const send = (chunk: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          cleanup();
        }
      };
      const event = (name: string, data: unknown) => send(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);

      send('retry: 3000\n\n');
      event('init', initial);

      /** Faux si la session est fermée : la fenêtre encore ouverte revient à l'écran de connexion. */
      const recheck = async (): Promise<boolean> => {
        const [open, current] = await Promise.all([isSessionOpen(user.sessionId), refreshActor(user, actor)]);
        if (!open) {
          event('signed-out', {});
          cleanup();
          return false;
        }
        const changed = !sameRights(actor, current);
        actor = current;
        if (changed) event('rights', await snapshot());
        return true;
      };
      // Une vérification à la fois, pour garder l'ordre des alertes. Base indisponible : rien n'est envoyé, le client se resynchronise à la reconnexion.
      let queue = Promise.resolve();
      const enqueue = (task: () => Promise<void>) => {
        queue = queue.then(() => (closed ? undefined : task())).catch((error: unknown) => {
          logger.warn('Flux des alertes interrompu', { error });
          cleanup();
        });
      };

      const unsubscribe = await subscribeAlerts((row) => enqueue(async () => {
        if ((await recheck()) && canSeeAlert(actor, row)) event('alert', toStaffAlert(row));
      }));
      const heartbeat = setInterval(() => {
        send(': ping\n\n');
        enqueue(async () => void (await recheck()));
      }, HEARTBEAT_MS);
      const lifetime = setTimeout(() => cleanup(), MAX_LIFETIME_MS);
      cleanup = () => {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        clearTimeout(lifetime);
        unsubscribe();
        try {
          controller.close();
        } catch { /* déjà fermé */ }
      };
      request.signal.addEventListener('abort', () => cleanup());
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
