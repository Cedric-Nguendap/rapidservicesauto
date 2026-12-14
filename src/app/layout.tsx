import type { Metadata, Viewport } from 'next';
import { Inter, JetBrains_Mono, Rajdhani } from 'next/font/google';
import './globals.css';

// Polices auto-hébergées au build par next/font : aucun appel à Google Fonts à l'exécution.
const rajdhani = Rajdhani({
  subsets: ['latin'],
  weight: ['500', '600', '700'],
  variable: '--font-rajdhani',
  display: 'swap',
});
const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' });
const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['500', '600'],
  variable: '--font-jetbrains-mono',
  display: 'swap',
});

/**
 * Toutes les pages sont rendues à la demande : elles lisent la base (catalogue, réglages, session).
 * Sans cela, `next build` tente de les pré-rendre pendant la construction de l'image Docker, où ni la
 * base ni la configuration (APP_URL, APP_SECRET, DATABASE_URL) n'existent : la construction échoue.
 */
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: {
    default: 'Rapide Services Auto — Votre véhicule, notre priorité !',
    template: '%s · Rapide Services Auto',
  },
  description:
    'Pièces détachées automobiles, entretien et réparation toutes marques au Gabon. Paiement Mobile Money, retrait au garage ou livraison.',
};

export const viewport: Viewport = {
  themeColor: '#04183F',
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="fr" className={`${rajdhani.variable} ${inter.variable} ${jetbrainsMono.variable}`}>
      <body className="min-h-dvh antialiased">{children}</body>
    </html>
  );
}
