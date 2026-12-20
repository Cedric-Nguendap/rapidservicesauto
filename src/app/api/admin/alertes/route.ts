import { isSessionOpen } from '@/modules/identity';
import { getActor, getSessionUser } from '@/modules/identity/session';
import { canSeeAlert, countUnreadAlerts, lastReadAlertId, listAlerts, toStaffAlert } from '@/platform/alerts';
import { subscribeAlerts } from '@/platform/alerts/hub';

export const dynamic = 'force-dynamic';

const HEARTBEAT_MS = 25_000;
/** Le flux est fermé régulièrement : le navigateur se reconnecte seul, ce qui revérifie la session. */
const MAX_LIFETIME_MS = 30 * 60_000;

/**
 * Flux temps réel des alertes du personnel (Server-Sent Events).
 * `init` : dernières alertes et nombre de non lues ; `alert` : chaque nouvelle alerte visible par l'utilisateur ;
 * `signed-out` : session fermée à distance.
 */
export async function GET(request: Request) {
  const actor = await getActor();
  const user = await getSessionUser();
  if (!user || !actor.isStaff) return new Response('Accès refusé', { status: 403 });
  const [alerts, unread, lastRead] = await Promise.all([listAlerts(actor, { limit: 20 }), countUnreadAlerts(actor), lastReadAlertId(actor)]);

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
      event('init', { alerts, unread, lastRead });
      const unsubscribe = await subscribeAlerts((row) => {
        if (canSeeAlert(actor, row)) event('alert', toStaffAlert(row));
      });
      const heartbeat = setInterval(() => {
        send(': ping\n\n');
        // Session fermée à distance : la fenêtre encore ouverte revient à l'écran de connexion.
        void isSessionOpen(user.sessionId).then((open) => {
          if (open) return;
          event('signed-out', {});
          cleanup();
        }, () => undefined);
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
