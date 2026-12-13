import Image from 'next/image';
import Link from 'next/link';

/** Logo officiel, uniquement sur fond clair (une version claire reste à fournir par l'entreprise). */
export function Logo({ className = 'h-11 w-auto' }: { className?: string }) {
  return (
    <Link href="/" aria-label="Rapide Services Auto, accueil" className="flex-none">
      <Image src="/brand/logo-rsa.png" alt="Rapide Services Auto" width={1774} height={887} sizes="140px" priority className={className} />
    </Link>
  );
}

/**
 * Logo officiel pour les fonds marine (barre latérale du back-office) : le logo, bleu et orange,
 * reste lisible sur une plaque claire, sans retouche des couleurs de la marque.
 */
export function Wordmark({ subtitle }: { subtitle: string }) {
  return (
    <span className="flex w-full flex-col gap-2">
      <span className="chamfer-sm block w-full bg-white px-3 py-2">
        <Image src="/brand/logo-rsa-compact.png" alt="Rapide Services Auto" width={656} height={222} sizes="190px" priority className="h-auto w-full max-w-[200px]" />
      </span>
      <span className="text-[11px] font-semibold tracking-wider text-blue-200 uppercase">{subtitle}</span>
    </span>
  );
}

/** Emblème seul (bouclier), pour les espaces réduits sur fond clair. */
export function Emblem({ className = 'size-9' }: { className?: string }) {
  return <Image src="/brand/app-96.png" alt="" width={96} height={96} className={className} />;
}
