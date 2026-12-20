'use client';

import { useEffect, useState } from 'react';
import { CloudUpload } from 'lucide-react';
import { OFFLINE_APP_URL, refreshSnapshot, storeOfflineApp } from './sync';
import { listVaults, offlineSupported } from './vault';

const REFRESH_MS = 10 * 60_000;

/**
 * Présent sur toutes les pages du back-office. Si la personne a activé le mode hors ligne sur cet appareil, sa copie est
 * mise à jour en arrière-plan, pour être récente le jour de la coupure. Signale aussi les saisies restées à envoyer.
 */
export function OfflineKeeper({ userId }: { userId: string }) {
  const [waiting, setWaiting] = useState(0);

  useEffect(() => {
    if (!offlineSupported()) return;
    let shellStored = false;
    const check = async () => {
      const vault = (await listVaults()).find((v) => v.userId === userId);
      setWaiting(vault?.waiting ?? 0);
      if (!vault) return;
      if (!shellStored) {
        // Une fois par ouverture du back-office : suit les nouvelles versions de l'application.
        await storeOfflineApp();
        shellStored = true;
      }
      if (Date.now() - vault.snapshotAt > REFRESH_MS) await refreshSnapshot(userId);
    };
    // Échec sans conséquence : la copie précédente reste utilisable et un nouvel essai suit.
    const run = () => void check().catch(() => undefined);
    const first = setTimeout(run, 3_000); // Après l'affichage de la page.
    const timer = setInterval(run, REFRESH_MS / 2);
    window.addEventListener('online', run);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      window.removeEventListener('online', run);
    };
  }, [userId]);

  if (!waiting) return null;
  return (
    <a href={OFFLINE_APP_URL} className="flex items-center gap-3 bg-orange-500 px-4 py-3 text-sm font-semibold text-blue-900 hover:text-blue-900 lg:px-7 print:hidden">
      <CloudUpload size={20} strokeWidth={1.75} aria-hidden="true" />
      {waiting} saisie{waiting > 1 ? 's' : ''} hors ligne à envoyer depuis cet appareil. Saisir le code PIN
    </a>
  );
}
