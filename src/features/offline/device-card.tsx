'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { OFFLINE_MAX_AGE_DAYS } from '@/modules/offline/domain/operations';
import { Button, buttonClass } from '@/ui/button';
import { Alert, Card, Details, formatDateTime, Pill } from '@/ui/display';
import { ConfirmDialog } from '@/ui/dialog';
import { TextField } from '@/ui/form';
import { toast } from '@/ui/toast';
import { fetchSnapshot, OFFLINE_APP_URL, RefusedError, refreshSnapshot, storeOfflineApp } from './sync';
import { createVault, listVaults, offlineSupported, removeVault, weakPin, type VaultInfo } from './vault';

const messageOf = (error: unknown) => (error instanceof RefusedError ? error.message : 'Opération impossible. Vérifiez la connexion et réessayez.');

/** Activation du mode hors ligne sur l'appareil utilisé, état de la copie et retrait. */
export function DeviceCard({ userId }: { userId: string }) {
  const [state, setState] = useState<'loading' | 'unsupported' | VaultInfo | null>('loading');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ field?: string; message: string } | null>(null);
  const [removing, setRemoving] = useState(false);

  const load = useCallback(async () => {
    setState(offlineSupported() ? (await listVaults()).find((v) => v.userId === userId) ?? null : 'unsupported');
  }, [userId]);
  useEffect(() => {
    const first = setTimeout(() => void load().catch(() => setState('unsupported')), 0);
    return () => clearTimeout(first);
  }, [load]);

  const run = async (work: () => Promise<string>) => {
    setBusy(true);
    setError(null);
    try {
      toast(await work());
      await load();
    } catch (cause) {
      setError({ message: messageOf(cause) });
    } finally {
      setBusy(false);
    }
  };

  const activate = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const pin = String(form.get('pin'));
    const weak = weakPin(pin);
    if (weak) return setError({ field: 'pin', message: weak });
    if (pin !== form.get('confirmation')) return setError({ field: 'confirmation', message: 'Les deux codes sont différents.' });
    void run(async () => {
      const snapshot = await fetchSnapshot();
      await storeOfflineApp();
      await createVault(snapshot, pin);
      // Demande au navigateur de ne pas effacer la copie quand le disque se remplit.
      await navigator.storage?.persist?.().catch(() => false);
      return 'Cet appareil est prêt à travailler hors ligne.';
    });
  };

  if (state === 'loading') return <Card title="Cet appareil"><p className="text-steel-700" aria-busy="true">Vérification…</p></Card>;
  if (state === 'unsupported') return <Card title="Cet appareil"><Alert tone="warning">Ce navigateur ne permet pas de travailler hors ligne. Utilisez Chrome ou Edge à jour, hors navigation privée.</Alert></Card>;

  return (
    <Card title="Cet appareil" action={<Pill tone={state ? 'success' : 'neutral'}>{state ? 'Prêt' : 'Non activé'}</Pill>}>
      {error && !error.field && <Alert tone="danger">{error.message}</Alert>}
      {state ? (
        <>
          <Details items={[['Dernière copie', formatDateTime(new Date(state.snapshotAt))], ['Saisies à envoyer', String(state.waiting)]]} />
          <p className="text-sm text-steel-700">Sans connexion, ouvrez le back-office comme d’habitude : l’écran hors ligne s’affiche et demande votre code PIN. La copie reste utilisable {OFFLINE_MAX_AGE_DAYS} jours.</p>
          <div className="flex flex-wrap gap-3">
            <a href={OFFLINE_APP_URL} className={buttonClass('primary', 'sm')}>Ouvrir le mode hors ligne</a>
            <Button variant="neutral" size="sm" disabled={busy} onClick={() => void run(async () => { await storeOfflineApp(); await refreshSnapshot(userId); return 'Copie mise à jour.'; })}>{busy ? 'Mise à jour…' : 'Mettre à jour'}</Button>
            <Button variant="neutral" size="sm" disabled={busy} onClick={() => setRemoving(true)}>Retirer de cet appareil</Button>
          </div>
          <ConfirmDialog open={removing} tone="danger" onCancel={() => setRemoving(false)} onConfirm={() => { setRemoving(false); void run(async () => { await removeVault(userId); return 'Copie retirée de cet appareil.'; }); }}
            message={state.waiting > 0
              ? `${state.waiting} saisie(s) n’ont pas été envoyées et seront PERDUES. Retirer quand même la copie hors ligne ?`
              : 'Retirer la copie hors ligne de cet appareil ?'} />
        </>
      ) : (
        <form onSubmit={activate} className="flex flex-col gap-4">
          <p className="text-sm text-steel-700">Choisissez un code PIN : il remplace votre mot de passe pendant une coupure. Il n’est enregistré nulle part. S’il est oublié, les saisies non envoyées sont perdues.</p>
          <TextField label="Code PIN (6 à 12 chiffres)" name="pin" type="password" inputMode="numeric" autoComplete="off" required error={error?.field === 'pin' ? error.message : undefined} />
          <TextField label="Répéter le code" name="confirmation" type="password" inputMode="numeric" autoComplete="off" required error={error?.field === 'confirmation' ? error.message : undefined} />
          <Button type="submit" disabled={busy} className="self-start">{busy ? 'Préparation…' : 'Activer sur cet appareil'}</Button>
        </form>
      )}
    </Card>
  );
}
