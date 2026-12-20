'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Lock, RefreshCw } from 'lucide-react';
import { localInterventions, localStock, type OfflineOperation, type OfflineSnapshot, type OperationPayload, type OperationType } from '@/modules/offline/domain/operations';
import { Button, buttonClass } from '@/ui/button';
import { cn } from '@/ui/cn';
import { Alert, formatDateTime, Pill } from '@/ui/display';
import { toast } from '@/ui/toast';
import { OFFLINE_APP_URL, RefusedError, synchronize, UnreachableError } from '../sync';
import { addOperation, listOperations, readSnapshot, snapshotExpired, type OpenVault, type OutboxEntry } from '../vault';
import { AppointmentsTab, CustomersTab } from './lists';
import { OutboxTab } from './outbox';
import { SaleTab } from './sale';
import { StockTab } from './stock';
import { Unlock } from './unlock';
import { WorkshopTab } from './workshop';

const SYNC_MS = 30_000;
const LOCK_AFTER_MS = 15 * 60_000;

/** Enregistre une saisie sur l'appareil ; l'envoi suit dès que le serveur répond. */
export type Submit = <T extends OperationType>(type: T, payload: OperationPayload<T>) => Promise<OfflineOperation>;

export function OfflineApp() {
  const [vault, setVault] = useState<OpenVault | null>(null);
  const lock = useCallback(() => setVault(null), []);
  return vault ? <Workspace key={vault.userId} vault={vault} onLock={lock} /> : <Unlock onOpen={setVault} />;
}

type Link = { state: 'syncing' | 'online' | 'offline' } | { state: 'refused'; message: string; needsSignIn: boolean };
type TabId = 'vente' | 'stock' | 'clients' | 'rendez-vous' | 'atelier' | 'saisies';

function Workspace({ vault, onLock }: { vault: OpenVault; onLock: () => void }) {
  const [data, setData] = useState<{ snapshot: OfflineSnapshot; at: number } | null>(null);
  const [entries, setEntries] = useState<OutboxEntry[]>([]);
  const [link, setLink] = useState<Link>({ state: 'syncing' });
  const [tab, setTab] = useState<TabId | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const busy = useRef(false);

  const reload = useCallback(async () => {
    const [copy, operations] = await Promise.all([readSnapshot(vault), listOperations(vault)]);
    setData(copy);
    setEntries(operations);
  }, [vault]);

  const sync = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      await synchronize(vault);
      setLink({ state: 'online' });
    } catch (error) {
      if (error instanceof RefusedError) setLink({ state: 'refused', message: error.message, needsSignIn: error.needsSignIn });
      else if (error instanceof UnreachableError) setLink({ state: 'offline' });
      else setFailure('Cet appareil n’arrive plus à lire ou à écrire la copie hors ligne. Ne retirez pas le mode hors ligne avant d’avoir prévenu un responsable.');
    } finally {
      busy.current = false;
      await reload().catch(() => setFailure('La copie hors ligne de cet appareil est illisible.'));
    }
  }, [vault, reload]);

  useEffect(() => {
    // Affiche d'abord la copie locale, puis tente l'échange.
    const first = setTimeout(() => void reload().catch(() => setFailure('La copie hors ligne de cet appareil est illisible.')).then(sync), 0);
    const timer = setInterval(() => void sync(), SYNC_MS);
    const onOnline = () => void sync();
    window.addEventListener('online', onOnline);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      window.removeEventListener('online', onOnline);
    };
  }, [reload, sync]);

  // Verrouillage automatique d'un poste laissé ouvert.
  useEffect(() => {
    let timer = setTimeout(onLock, LOCK_AFTER_MS);
    const restart = () => {
      clearTimeout(timer);
      timer = setTimeout(onLock, LOCK_AFTER_MS);
    };
    window.addEventListener('pointerdown', restart);
    window.addEventListener('keydown', restart);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pointerdown', restart);
      window.removeEventListener('keydown', restart);
    };
  }, [onLock]);

  const submit: Submit = useCallback(async (type, payload) => {
    const operation = { id: crypto.randomUUID(), type, payload, performedAt: new Date().toISOString() } as OfflineOperation;
    await addOperation(vault, operation);
    await reload();
    toast('Enregistré sur cet appareil.');
    void sync();
    return operation;
  }, [vault, reload, sync]);

  // Saisies que la copie ne contient pas encore : en attente, refusées, ou envoyées après la dernière copie.
  const waiting = useMemo(
    () => entries.filter((e) => e.status === 'pending' || e.status === 'conflict' || (e.status === 'applied' && (e.syncedAt ?? 0) >= (data?.at ?? 0))).map((e) => e.operation).reverse(),
    [entries, data],
  );
  const stock = useMemo(() => localStock(data?.snapshot.products ?? [], waiting), [data, waiting]);
  const interventions = useMemo(() => localInterventions(data?.snapshot.interventions ?? [], waiting), [data, waiting]);

  if (failure) return <main className="mx-auto max-w-2xl p-4"><Alert tone="danger" title="Copie hors ligne inutilisable">{failure}</Alert></main>;
  if (!data) return <main className="p-6 text-steel-700" aria-busy="true">Ouverture de la copie…</main>;

  const { snapshot, at } = data;
  const pending = entries.filter((e) => e.status === 'pending').length;
  const conflicts = entries.filter((e) => e.status === 'conflict').length;
  const tabs = [
    snapshot.allowed.sale && { id: 'vente', label: 'Vente' },
    snapshot.products.length > 0 && { id: 'stock', label: 'Produits et stock' },
    snapshot.customers.length > 0 && { id: 'clients', label: 'Clients' },
    snapshot.appointments.length > 0 && { id: 'rendez-vous', label: 'Rendez-vous' },
    snapshot.allowed.workshop && { id: 'atelier', label: 'Atelier' },
    { id: 'saisies', label: 'Mes saisies', count: pending + conflicts },
  ].filter((t) => !!t) as { id: TabId; label: string; count?: number }[];
  const current = tab ?? tabs[0]!.id;
  const expired = snapshotExpired(at);

  return (
    <div className="flex min-h-dvh flex-col bg-steel-50">
      <header className="sticky top-0 z-30 bg-blue-900 text-white print:hidden">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 px-4 py-3">
          {/* eslint-disable-next-line @next/next/no-img-element -- doit s'afficher sans le serveur d'images */}
          <img src="/brand/app-96.png" alt="" width={36} height={36} className="rounded-sm bg-white" />
          <div className="min-w-0 flex-1 leading-tight">
            <p className="font-display text-lg font-bold uppercase">Mode hors ligne</p>
            <p className="truncate text-xs text-blue-200">{vault.name} · copie du {formatDateTime(new Date(at))}</p>
          </div>
          <span role="status"><LinkPill link={link} pending={pending} /></span>
          <Button variant="white" size="sm" onClick={() => { setLink({ state: 'syncing' }); void sync(); }} disabled={link.state === 'syncing'}><RefreshCw size={16} aria-hidden="true" /><span className="max-sm:sr-only">Synchroniser</span></Button>
          <Button variant="white" size="sm" onClick={onLock}><Lock size={16} aria-hidden="true" /><span className="max-sm:sr-only">Se déconnecter</span></Button>
        </div>
        <nav aria-label="Écrans hors ligne" className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-4">
          {tabs.map((t) => (
            <button key={t.id} type="button" onClick={() => setTab(t.id)} aria-current={t.id === current ? 'page' : undefined}
              className={cn('flex min-h-11 flex-none items-center gap-2 border-b-4 px-3 text-sm font-semibold', t.id === current ? 'border-orange-500' : 'border-transparent text-blue-100 hover:text-white')}>
              {t.label}{!!t.count && <span className="rounded-full bg-orange-500 px-2 text-xs leading-5 font-bold text-blue-900">{t.count}</span>}
            </button>
          ))}
        </nav>
      </header>
      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-5 px-4 py-6">
        {link.state === 'online' && (
          <div className="print:hidden"><Alert tone="success" title={pending ? `Connexion rétablie, ${pending} saisie${pending > 1 ? 's' : ''} encore à envoyer.` : 'Connexion rétablie, vos saisies sont envoyées.'}>
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- sortie complète de l'application hors ligne */}
            <a href="/admin">Revenir au back-office</a>
          </Alert></div>
        )}
        {link.state === 'refused' && (
          <div className="print:hidden"><Alert tone="warning" title="Vos saisies ne sont pas encore envoyées">
            <span>{link.message}</span>
            {link.needsSignIn && <a href={`/connexion?suite=${OFFLINE_APP_URL}`} className={buttonClass('secondary', 'sm', 'self-start')}>Se reconnecter</a>}
          </Alert></div>
        )}
        {conflicts > 0 && current !== 'saisies' && (
          <div className="print:hidden"><Alert tone="warning" title={`${conflicts} saisie${conflicts > 1 ? 's' : ''} à vérifier`}>
            <button type="button" className="self-start underline" onClick={() => setTab('saisies')}>Voir pourquoi</button>
          </Alert></div>
        )}
        {expired && current !== 'saisies' ? (
          <Alert tone="danger" title="Copie trop ancienne">Cet appareil n’a pas contacté le serveur depuis plus de 7 jours. Retrouvez une connexion pour continuer. Vos saisies sont conservées.</Alert>
        ) : (
          <>
            {current === 'vente' && <SaleTab snapshot={snapshot} stock={stock} submit={submit} />}
            {current === 'stock' && <StockTab snapshot={snapshot} stock={stock} submit={submit} />}
            {current === 'clients' && <CustomersTab customers={snapshot.customers} />}
            {current === 'rendez-vous' && <AppointmentsTab appointments={snapshot.appointments} />}
            {current === 'atelier' && <WorkshopTab interventions={interventions} waiting={waiting} submit={submit} />}
            {current === 'saisies' && <OutboxTab entries={entries} />}
          </>
        )}
      </main>
    </div>
  );
}

function LinkPill({ link, pending }: { link: Link; pending: number }) {
  if (link.state === 'syncing') return <Pill tone="info">Connexion…</Pill>;
  if (link.state === 'online') return <Pill tone="success">Connecté</Pill>;
  return <Pill tone="warning">{link.state === 'offline' ? 'Sans connexion' : 'Non synchronisé'}{pending > 0 ? ` · ${pending} en attente` : ''}</Pill>;
}
