import 'server-only';
import { Client } from 'pg';
import { getEnv } from '@/platform/config/env';
import { logger } from '@/platform/logger';
import { ALERT_CHANNEL, getAlert } from './index';

type Row = NonNullable<Awaited<ReturnType<typeof getAlert>>>;
type Listener = (alert: Row) => void;

interface HubState {
  listeners: Set<Listener>;
  client: Client | null;
  connecting: Promise<void> | null;
  retryDelay: number;
}

// Une seule connexion LISTEN par processus, partagée par tous les écrans connectés (conservée au rechargement à chaud).
const globalState = globalThis as unknown as { __rsaAlertHub?: HubState };
const hub = (): HubState => (globalState.__rsaAlertHub ??= { listeners: new Set(), client: null, connecting: null, retryDelay: 1000 });

function scheduleReconnect(state: HubState) {
  state.client = null;
  if (state.listeners.size === 0) return;
  const delay = state.retryDelay;
  state.retryDelay = Math.min(delay * 2, 30_000);
  setTimeout(() => void connect(state), delay);
}

async function connect(state: HubState): Promise<void> {
  if (state.client || state.connecting) return state.connecting ?? undefined;
  state.connecting = (async () => {
    const client = new Client({ connectionString: getEnv().DATABASE_URL });
    client.on('notification', (message) => {
      if (message.channel !== ALERT_CHANNEL || !message.payload) return;
      void getAlert(message.payload).then((row) => {
        if (row) for (const listener of state.listeners) listener(row);
      }).catch((error: unknown) => logger.error('Lecture d’une alerte impossible', { error }));
    });
    const lost = (error?: unknown) => {
      if (state.client !== client) return;
      logger.warn('Connexion des alertes perdue, reconnexion', { error });
      client.end().catch(() => undefined);
      scheduleReconnect(state);
    };
    client.on('error', lost);
    client.on('end', () => lost());
    try {
      await client.connect();
      await client.query(`listen ${ALERT_CHANNEL}`);
      state.client = client;
      state.retryDelay = 1000;
    } catch (error) {
      logger.error('Écoute des alertes impossible', { error });
      client.end().catch(() => undefined);
      scheduleReconnect(state);
    }
  })().finally(() => {
    state.connecting = null;
  });
  return state.connecting;
}

/** Reçoit chaque nouvelle alerte validée en base. Renvoie la fonction de désabonnement. */
export async function subscribeAlerts(listener: Listener): Promise<() => void> {
  const state = hub();
  state.listeners.add(listener);
  await connect(state);
  return () => {
    state.listeners.delete(listener);
    if (state.listeners.size === 0 && state.client) {
      const client = state.client;
      state.client = null;
      client.end().catch(() => undefined);
    }
  };
}
