import Image from 'next/image';

/**
 * Page d'attente du socle technique (lot 1.1).
 * Remplacée par la vraie page d'accueil au lot 1.5, d'après la maquette validée.
 */
export default function HomePage() {
  return (
    <main className="blueprint relative flex min-h-dvh items-center overflow-hidden px-4 py-16 text-white sm:px-8">
      <div
        aria-hidden="true"
        className="absolute -right-16 bottom-24 h-8 w-[min(760px,80vw)] -rotate-12 bg-orange-500"
      />
      <div
        aria-hidden="true"
        className="absolute -right-16 bottom-16 h-2.5 w-[min(520px,60vw)] -rotate-12 bg-yellow-500"
      />
      <div className="relative mx-auto flex w-full max-w-5xl flex-col gap-8">
        <div className="chamfer w-fit bg-white px-6 py-4">
          <Image
            src="/brand/logo-rsa.png"
            alt="Rapide Services Auto"
            width={320}
            height={160}
            priority
            className="h-auto w-56 sm:w-72"
          />
        </div>
        <p className="font-mono text-sm tracking-[0.08em] text-yellow-500">
          PIÈCES DÉTACHÉES · ENTRETIEN · RÉPARATION
        </p>
        <h1 className="font-display text-5xl leading-[0.95] font-bold uppercase text-balance sm:text-7xl">
          Votre véhicule,
          <br />
          <span className="text-orange-500">notre priorité&nbsp;!</span>
        </h1>
        <p className="max-w-xl text-lg text-blue-100">
          Notre boutique en ligne et la prise de rendez-vous au garage arrivent bientôt.
        </p>
      </div>
    </main>
  );
}
