import type { Metadata } from 'next';
import { OfflineApp } from '@/features/offline/app/offline-app';
import { Toaster } from '@/ui/toast';

export const metadata: Metadata = {
  title: 'Mode hors ligne · Back-office RSA',
  robots: { index: false, follow: false },
  manifest: '/admin.webmanifest',
};

/**
 * Application hors ligne du back-office, conservée sur l'appareil par public/admin-sw.js. Cette page est la même pour
 * tous et ne contient AUCUNE donnée : tout vient de la copie chiffrée locale, ouverte par le code PIN. Elle est en
 * dehors de /admin, dont la mise en page exige une session et affiche des informations personnelles.
 */
export default function OfflinePage() {
  return (
    <>
      <OfflineApp />
      <Toaster />
    </>
  );
}
