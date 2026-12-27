'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ComponentType } from 'react';
import Link from 'next/link';
import type { Route } from 'next';
import { usePathname, useRouter } from 'next/navigation';
import {
  Bell, BellRing, CalendarClock, DatabaseBackup, Download, FileText, MessageSquare, PackageMinus, ShoppingBag, Star, Truck, Undo2, Volume2, VolumeX, Wallet, Wrench, X, type LucideProps,
} from 'lucide-react';
import { ALERT_KINDS, type AlertKind, type StaffAlert } from '@/platform/alerts/kinds';
import { buttonClass } from '@/ui/button';
import { cn } from '@/ui/cn';
import { audioReady, playChime, unlockAudio } from './alert-sound';

const STREAM_URL = '/api/admin/alertes';
const SOUND_KEY = 'rsa:alertes:son';
const DISMISS_KEY = 'rsa:alertes:activation-masquee';
const CARD_LIFETIME_MS = 20_000;

const KIND_STYLE: Record<AlertKind, { icon: ComponentType<LucideProps>; tone: string }> = {
  order: { icon: ShoppingBag, tone: 'bg-orange-100 text-orange-700' },
  payment: { icon: Wallet, tone: 'bg-success-50 text-success-700' },
  appointment: { icon: CalendarClock, tone: 'bg-blue-100 text-blue-700' },
  request: { icon: MessageSquare, tone: 'bg-yellow-50 text-yellow-800' },
  quote: { icon: FileText, tone: 'bg-blue-100 text-blue-700' },
  return: { icon: Undo2, tone: 'bg-yellow-50 text-yellow-800' },
  review: { icon: Star, tone: 'bg-yellow-50 text-yellow-800' },
  intervention: { icon: Wrench, tone: 'bg-blue-100 text-blue-700' },
  delivery: { icon: Truck, tone: 'bg-orange-100 text-orange-700' },
  stock: { icon: PackageMinus, tone: 'bg-yellow-50 text-yellow-800' },
  system: { icon: DatabaseBackup, tone: 'bg-danger-50 text-danger-700' },
};

interface InstallPrompt extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

type Permission = NotificationPermission | 'unsupported';

const noSubscription = () => () => {};
/** Valeur lue dans le navigateur (préférence, capacité) ; `server` pendant le rendu serveur et l'hydratation. */
const useBrowserValue = <T,>(read: () => T, server: T) => useSyncExternalStore(noSubscription, read, () => server);

const relative = new Intl.RelativeTimeFormat('fr', { numeric: 'auto' });
function ago(iso: string, now: number): string {
  const minutes = Math.round((new Date(iso).getTime() - now) / 60_000);
  if (minutes > -1) return 'à l’instant';
  if (minutes > -60) return relative.format(minutes, 'minute');
  const hours = Math.round(minutes / 60);
  if (hours > -24) return relative.format(hours, 'hour');
  return relative.format(Math.round(hours / 24), 'day');
}

function KindIcon({ kind, size = 18 }: { kind: AlertKind; size?: number }) {
  const { icon: Icon, tone } = KIND_STYLE[kind] ?? KIND_STYLE.order;
  return <span className={cn('flex flex-none items-center justify-center rounded-full', tone, size > 18 ? 'size-11' : 'size-9')}><Icon size={size} strokeWidth={1.75} aria-hidden="true" /></span>;
}

/** Une seule fenêtre joue le son et affiche la notification système quand plusieurs onglets sont ouverts. */
async function claim(id: string): Promise<boolean> {
  if (!('locks' in navigator)) return true;
  return new Promise((resolve) => {
    void navigator.locks.request(`rsa-alerte-${id}`, { ifAvailable: true }, async (lock) => {
      resolve(lock !== null);
      if (lock) await new Promise((r) => setTimeout(r, 15_000));
    });
  });
}

async function showSystemNotification(alert: StaffAlert, silent: boolean, userId: string) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const options: NotificationOptions & { renotify?: boolean; requireInteraction?: boolean } = {
    body: alert.body ?? ALERT_KINDS[alert.kind], tag: alert.id, icon: '/brand/app-192.png', badge: '/brand/app-96.png',
    data: { url: alert.url, userId }, silent, requireInteraction: alert.kind === 'order',
  };
  const registration = await navigator.serviceWorker?.getRegistration('/admin').catch(() => undefined);
  if (registration) {
    await registration.showNotification(alert.title, options);
  } else {
    const notification = new Notification(alert.title, options);
    notification.onclick = () => {
      window.focus();
      window.location.assign(alert.url);
    };
  }
}

/** Poste partagé : les notifications Windows de la personne précédente disparaissent quand une autre se connecte. */
async function clearOthersNotifications(userId: string) {
  const registration = await navigator.serviceWorker?.getRegistration('/admin');
  for (const shown of (await registration?.getNotifications()) ?? []) {
    if ((shown.data as { userId?: string } | null)?.userId !== userId) shown.close();
  }
}

/**
 * Centre d'alertes du back-office : flux temps réel (SSE), cloche avec compteur, cartes à l'écran,
 * carillon, notifications système et pastille sur l'icône de l'application installée.
 */
export function AlertCenter({ userId }: { userId: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const [alerts, setAlerts] = useState<StaffAlert[]>([]);
  const [unread, setUnread] = useState(0);
  const [cards, setCards] = useState<StaffAlert[]>([]);
  const [connected, setConnected] = useState(false);
  const [open, setOpen] = useState(false);
  const storedSound = useBrowserValue(() => localStorage.getItem(SOUND_KEY) !== 'off', true);
  const storedDismiss = useBrowserValue(() => localStorage.getItem(DISMISS_KEY) === '1', true);
  const browserPermission = useBrowserValue<Permission>(() => ('Notification' in window ? Notification.permission : 'unsupported'), 'unsupported');
  const standalone = useBrowserValue(() => window.matchMedia('(display-mode: standalone)').matches, false);
  const [soundChoice, setSoundChoice] = useState<boolean | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [permissionChoice, setPermission] = useState<Permission | null>(null);
  // Le son reste bloqué jusqu'au premier clic ou à la première touche (règle des navigateurs).
  const [soundBlocked, setSoundBlocked] = useState(true);
  const [installPrompt, setInstallPrompt] = useState<InstallPrompt | null>(null);
  const [justInstalled, setInstalled] = useState(false);
  const soundOn = soundChoice ?? storedSound;
  const permission = permissionChoice ?? browserPermission;
  const installed = justInstalled || standalone;
  const activationHidden = dismissed || storedDismiss;
  const [now, setNow] = useState(() => Date.now());
  // Alertes déjà reçues. Pas une comparaison d'identifiants : deux opérations simultanées peuvent arriver dans le désordre.
  const seen = useRef<Set<string> | null>(null);
  const soundRef = useRef(true);
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    soundRef.current = soundOn;
  }, [soundOn]);

  // Service worker, installation, déblocage du son, navigation demandée par une notification système.
  useEffect(() => {
    void navigator.serviceWorker?.register('/admin-sw.js', { scope: '/admin' }).catch(() => undefined);
    void clearOthersNotifications(userId).catch(() => undefined);

    const onInstallPrompt = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as InstallPrompt);
    };
    const onInstalled = () => {
      setInstalled(true);
      setInstallPrompt(null);
    };
    // Le son n'est autorisé qu'après un geste de l'utilisateur : le premier clic ou la première touche suffit.
    const unlock = () => void unlockAudio().then((ok) => setSoundBlocked(!ok));
    const onMessage = (event: MessageEvent<{ type?: string; url?: string }>) => {
      if (event.data?.type === 'rsa:navigate' && event.data.url) router.push(new URL(event.data.url).pathname as Route);
    };
    window.addEventListener('beforeinstallprompt', onInstallPrompt);
    window.addEventListener('appinstalled', onInstalled);
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    navigator.serviceWorker?.addEventListener('message', onMessage);
    const clock = setInterval(() => setNow(Date.now()), 30_000);
    return () => {
      window.removeEventListener('beforeinstallprompt', onInstallPrompt);
      window.removeEventListener('appinstalled', onInstalled);
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
      navigator.serviceWorker?.removeEventListener('message', onMessage);
      clearInterval(clock);
    };
  }, [router, userId]);

  const announce = useCallback(async (fresh: StaffAlert[]) => {
    if (fresh.length === 0) return;
    setCards((current) => [...fresh.slice(0, 3), ...current].slice(0, 3));
    for (const alert of fresh.slice(0, 3)) setTimeout(() => setCards((current) => current.filter((c) => c.id !== alert.id)), CARD_LIFETIME_MS);
    const latest = fresh[0]!;
    if (!(await claim(latest.id))) return;
    const played = soundRef.current && playChime(latest.kind);
    if (soundRef.current && !played) setSoundBlocked(!audioReady());
    // Notification système si la fenêtre n'est pas sous les yeux, ou si le carillon n'a pas pu sonner.
    if (document.visibilityState === 'hidden' || !document.hasFocus() || !played) {
      const summary = fresh.length > 1 ? { ...latest, title: `${fresh.length} nouvelles alertes`, body: fresh.map((a) => a.title).join('\n') } : latest;
      // Sans carillon (son coupé ou bloqué), la notification système garde le son de Windows.
      await showSystemNotification(summary, played, userId).catch(() => undefined);
    }
  }, [userId]);

  // Flux temps réel : le navigateur se reconnecte seul ; les alertes arrivées pendant la coupure sont annoncées.
  useEffect(() => {
    const source = new EventSource(STREAM_URL);
    source.addEventListener('open', () => setConnected(true));
    source.addEventListener('error', () => setConnected(false));
    source.addEventListener('init', (event) => {
      const data = JSON.parse((event as MessageEvent<string>).data) as { alerts: StaffAlert[]; unread: number };
      setConnected(true);
      setAlerts(data.alerts);
      setUnread(data.unread);
      const known = seen.current;
      seen.current = new Set([...(known ?? []), ...data.alerts.map((a) => a.id)]);
      // Coupure : seules les alertes plus récentes que la dernière reçue sont annoncées, pas les anciennes que la liste fait remonter.
      const last = [...(known ?? [])].sort().at(-1);
      if (known) void announce(data.alerts.filter((a) => !known.has(a.id) && (!last || a.id > last)));
    });
    // Droits modifiés : la liste et le menu ne montrent plus que ce qui concerne le nouveau rôle.
    source.addEventListener('rights', (event) => {
      const data = JSON.parse((event as MessageEvent<string>).data) as { alerts: StaffAlert[]; unread: number };
      for (const { id } of data.alerts) seen.current?.add(id);
      setAlerts(data.alerts);
      setUnread(data.unread);
      setCards([]);
      router.refresh();
    });
    source.addEventListener('alert', (event) => {
      const alert = JSON.parse((event as MessageEvent<string>).data) as StaffAlert;
      if (seen.current?.has(alert.id)) return;
      (seen.current ??= new Set()).add(alert.id);
      setAlerts((current) => [alert, ...current].slice(0, 30));
      setUnread((n) => n + 1);
      void announce([alert]);
      router.refresh(); // Met à jour les compteurs du menu et la page affichée.
    });
    source.addEventListener('signed-out', () => {
      source.close();
      window.location.reload(); // Session fermée : le serveur renvoie vers la connexion.
    });
    return () => source.close();
  }, [announce, router]);

  // Compteur dans le titre de l'onglet et pastille sur l'icône de l'application installée.
  useEffect(() => {
    const timer = setTimeout(() => {
      const base = document.title.replace(/^\(\d+\) /, '');
      document.title = unread > 0 ? `(${unread}) ${base}` : base;
    }, 50); // Après la mise à jour du titre par la navigation.
    const nav = navigator as Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
    if (unread > 0) void nav.setAppBadge?.(unread).catch(() => undefined);
    else void nav.clearAppBadge?.().catch(() => undefined);
    return () => clearTimeout(timer);
  }, [unread, pathname]);

  // Fermeture du panneau : clic à l'extérieur ou touche Échap.
  useEffect(() => {
    if (!open) return;
    const onClick = (event: MouseEvent) => {
      if (panel.current && !panel.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const markAllRead = useCallback(() => {
    const upTo = alerts[0]?.id;
    setUnread(0);
    if (upTo) void fetch(`${STREAM_URL}/lu`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ upTo }) }).catch(() => undefined);
  }, [alerts]);

  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next) setCards([]); // Les cartes rejoignent la liste du panneau.
    if (next && unread > 0) markAllRead();
  };

  const setSound = (on: boolean) => {
    setSoundChoice(on);
    soundRef.current = on;
    localStorage.setItem(SOUND_KEY, on ? 'on' : 'off');
    if (on) void unlockAudio().then((ok) => ok && playChime('test'));
  };

  /** Un seul clic : autorise le son et les notifications système, et fait entendre le carillon. */
  const activate = async () => {
    const ok = await unlockAudio();
    setSoundBlocked(!ok);
    if (ok && soundRef.current) playChime('test');
    if ('Notification' in window && Notification.permission === 'default') setPermission(await Notification.requestPermission());
    localStorage.setItem(DISMISS_KEY, '1');
    setDismissed(true);
  };

  const install = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    if (choice.outcome === 'accepted') setInstallPrompt(null);
  };

  const test = async () => {
    await unlockAudio();
    if (soundRef.current) playChime('order');
    await showSystemNotification({ id: `test-${Date.now()}`, kind: 'order', title: 'Test des alertes', body: 'Les notifications fonctionnent sur cet ordinateur.', url: '/admin', createdAt: new Date().toISOString() }, soundRef.current, userId);
  };

  const needsActivation = !activationHidden && (permission === 'default' || soundBlocked);

  return (
    <>
      <div ref={panel} className="relative flex-none">
        <button type="button" onClick={toggle} aria-expanded={open} aria-haspopup="dialog"
          aria-label={unread > 0 ? `Alertes : ${unread} non lue${unread > 1 ? 's' : ''}` : 'Alertes'}
          className="relative flex size-11 items-center justify-center rounded-sm border border-steel-200 text-steel-900 hover:bg-steel-50">
          {unread > 0 ? <BellRing size={20} strokeWidth={1.75} /> : <Bell size={20} strokeWidth={1.75} />}
          {unread > 0 && <span className="absolute -top-1.5 -right-1.5 min-w-5 rounded-full bg-orange-500 px-1 text-center text-xs leading-5 font-bold text-blue-900">{unread > 99 ? '99+' : unread}</span>}
          <span className={cn('absolute right-1 bottom-1 size-2 rounded-full ring-2 ring-white', connected ? 'bg-success-600' : 'bg-steel-300')} aria-hidden="true" />
        </button>

        {open && (
          <div role="dialog" aria-label="Alertes" className="absolute right-0 z-40 mt-2 flex max-h-[min(640px,80dvh)] w-[min(400px,calc(100vw-2rem))] flex-col rounded-md border border-steel-200 bg-white shadow-lg">
            <div className="flex items-center justify-between gap-2 border-b border-steel-100 px-4 py-3">
              <div>
                <p className="font-display text-base font-bold tracking-wide text-blue-900 uppercase">Alertes</p>
                <p className="flex items-center gap-1.5 text-xs text-steel-600">
                  <span className={cn('size-2 rounded-full', connected ? 'bg-success-600' : 'bg-steel-300')} aria-hidden="true" />
                  {connected ? 'En direct' : 'Reconnexion…'}
                </p>
              </div>
              <button type="button" onClick={() => setSound(!soundOn)} aria-pressed={soundOn}
                className="flex min-h-11 items-center gap-1.5 rounded-sm px-2 text-sm font-semibold text-steel-700 hover:bg-steel-50">
                {soundOn ? <Volume2 size={18} strokeWidth={1.75} aria-hidden="true" /> : <VolumeX size={18} strokeWidth={1.75} aria-hidden="true" />}
                {soundOn ? 'Son activé' : 'Son coupé'}
              </button>
            </div>

            <ul className="min-h-0 flex-1 overflow-y-auto">
              {alerts.length === 0 && <li className="px-4 py-10 text-center text-sm text-steel-600">Aucune alerte pour le moment.</li>}
              {alerts.map((alert) => (
                <li key={alert.id} className="border-b border-steel-100 last:border-0">
                  <Link href={alert.url as Route} onClick={() => setOpen(false)} className="flex gap-3 px-4 py-3 text-steel-900 no-underline hover:bg-steel-50">
                    <KindIcon kind={alert.kind} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold">{alert.title}</span>
                      {alert.body && <span className="block truncate text-sm text-steel-600">{alert.body}</span>}
                      <span className="block text-xs text-steel-500">{ALERT_KINDS[alert.kind]} · {ago(alert.createdAt, now)}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>

            <div className="flex flex-col gap-2 border-t border-steel-100 bg-steel-50 px-4 py-3 text-sm">
              {permission === 'default' && (
                <button type="button" onClick={() => void activate()} className={buttonClass('primary', 'sm', 'w-full')}>Activer les notifications Windows</button>
              )}
              {permission === 'denied' && (
                <p className="text-steel-700">Notifications bloquées : cliquez sur le cadenas à gauche de l’adresse, puis autorisez « Notifications ».</p>
              )}
              {installPrompt && !installed && (
                <button type="button" onClick={() => void install()} className={buttonClass('secondary', 'sm', 'w-full')}>
                  <Download size={18} aria-hidden="true" />Installer l’application sur cet ordinateur
                </button>
              )}
              <button type="button" onClick={() => void test()} className="min-h-11 self-start font-semibold text-blue-700 underline">Tester le son et la notification</button>
            </div>
          </div>
        )}
      </div>

      {/* Cartes des nouvelles alertes, en haut à droite. */}
      <div aria-live="polite" className="pointer-events-none fixed top-20 right-4 z-50 flex w-[min(380px,calc(100vw-2rem))] flex-col gap-2">
        {cards.map((alert) => (
          <div key={alert.id} role="status" className="pointer-events-auto flex gap-3 rounded-md border-l-4 border-orange-500 bg-white p-3 shadow-lg ring-1 ring-steel-200">
            <KindIcon kind={alert.kind} size={20} />
            <Link href={alert.url as Route} onClick={() => setCards((c) => c.filter((x) => x.id !== alert.id))} className="min-w-0 flex-1 text-steel-900 no-underline">
              <span className="block text-xs font-semibold tracking-wide text-orange-700 uppercase">{ALERT_KINDS[alert.kind]}</span>
              <span className="block font-semibold">{alert.title}</span>
              {alert.body && <span className="block truncate text-sm text-steel-600">{alert.body}</span>}
              <span className="mt-1 block text-sm font-semibold text-blue-700 underline">Ouvrir</span>
            </Link>
            <button type="button" aria-label="Fermer" onClick={() => setCards((c) => c.filter((x) => x.id !== alert.id))} className="flex size-9 flex-none items-center justify-center rounded-sm text-steel-500 hover:bg-steel-100">
              <X size={18} />
            </button>
          </div>
        ))}
      </div>

      {/* Activation en un clic (son et notifications), proposée tant qu'elle n'a pas été faite sur cet ordinateur. */}
      {needsActivation && (
        <div role="region" aria-label="Activer les alertes" className="fixed right-4 bottom-4 z-50 w-[min(380px,calc(100vw-2rem))] rounded-md bg-blue-900 p-4 text-white shadow-lg">
          <p className="flex items-center gap-2 font-display text-lg font-bold tracking-wide uppercase"><BellRing size={20} aria-hidden="true" />Alertes de l’équipe</p>
          <p className="mt-1 text-sm text-blue-100">Recevez un son et une notification Windows dès qu’un événement concerne votre rôle ou une tâche qui vous est confiée.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={() => void activate()} className={buttonClass('primary', 'sm')}>Activer les alertes</button>
            <button type="button" onClick={() => { localStorage.setItem(DISMISS_KEY, '1'); setDismissed(true); }} className="min-h-11 px-3 text-sm font-semibold text-blue-100 underline">Plus tard</button>
          </div>
        </div>
      )}
    </>
  );
}
