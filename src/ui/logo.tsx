import Image from 'next/image';
import Link from 'next/link';
import { Shield } from 'lucide-react';

/** Logo officiel, uniquement sur fond clair (une version claire reste à fournir par l'entreprise). */
export function Logo({ className = 'h-11 w-auto' }: { className?: string }) {
  return (
    <Link href="/" aria-label="Rapide Services Auto, accueil" className="flex-none">
      <Image src="/brand/logo-rsa.png" alt="Rapide Services Auto" width={1774} height={887} sizes="140px" priority className={className} />
    </Link>
  );
}

/** Signature texte pour les fonds marine. */
export function Wordmark({ subtitle }: { subtitle: string }) {
  return (
    <span className="flex items-center gap-2.5 text-white">
      <span className="chamfer-sm flex size-9 items-center justify-center bg-blue-600"><Shield size={18} strokeWidth={1.75} aria-hidden="true" /></span>
      <span className="flex flex-col leading-none">
        <span className="font-display text-base font-bold uppercase">Rapide Services</span>
        <span className="mt-1 text-[11px] tracking-wider text-blue-200 uppercase">{subtitle}</span>
      </span>
    </span>
  );
}
