'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { Button } from '@/ui/button';
import { Alert, Card, formatDateTime } from '@/ui/display';
import { SelectField, TextField } from '@/ui/form';
import { listVaults, openVault, VaultError, type OpenVault, type VaultInfo } from '../vault';

/** Connexion sans serveur : la personne choisit son nom et saisit son code PIN. */
export function Unlock({ onOpen }: { onOpen: (vault: OpenVault) => void }) {
  const [vaults, setVaults] = useState<VaultInfo[] | null>(null);
  const [userId, setUserId] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string>();
  const [opening, setOpening] = useState(false);

  useEffect(() => {
    listVaults().then((found) => {
      setVaults(found);
      setUserId(found[0]?.userId ?? '');
    }, () => setVaults([]));
  }, []);

  const unlock = async (event: FormEvent) => {
    event.preventDefault();
    setOpening(true);
    setError(undefined);
    try {
      onOpen(await openVault(userId, pin));
    } catch (cause) {
      setError(cause instanceof VaultError ? cause.message : 'Ouverture impossible sur cet appareil.');
      setPin('');
      setOpening(false);
    }
  };
  const selected = vaults?.find((v) => v.userId === userId);

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-steel-50 px-4 py-8">
      {/* eslint-disable-next-line @next/next/no-img-element -- doit s'afficher sans le serveur d'images */}
      <img src="/brand/logo-rsa-compact.png" alt="Rapide Services Auto" width={220} height={74} />
      <Card title="Travailler hors ligne" className="w-full max-w-md">
        {vaults === null && <p className="text-steel-700">Chargement…</p>}
        {vaults?.length === 0 && (
          <Alert tone="warning" title="Cet appareil n’est pas prêt">
            Connectez-vous au back-office avec Internet, puis activez ce mode dans « Hors ligne ».
          </Alert>
        )}
        {vaults && vaults.length > 0 && (
          <form onSubmit={unlock} className="flex flex-col gap-4">
            <SelectField label="Votre nom" name="user" value={userId} onChange={(e) => { setUserId(e.target.value); setError(undefined); }}
              options={vaults.map((v) => ({ value: v.userId, label: v.name }))} />
            <TextField label="Code PIN" name="pin" type="password" inputMode="numeric" autoComplete="off" required autoFocus value={pin} onChange={(e) => setPin(e.target.value)} error={error} />
            {selected && (
              <p className="text-sm text-steel-700">
                Copie du {formatDateTime(new Date(selected.snapshotAt))}.{selected.waiting > 0 && ` ${selected.waiting} saisie${selected.waiting > 1 ? 's' : ''} à envoyer.`}
              </p>
            )}
            <Button type="submit" size="lg" disabled={opening || !userId}>{opening ? 'Ouverture…' : 'Ouvrir'}</Button>
          </form>
        )}
      </Card>
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- vérifie la connexion en rechargeant */}
      <a href="/admin" className="text-sm">La connexion est revenue ? Ouvrir le back-office</a>
    </main>
  );
}
