import { cn } from './cn';

/**
 * Écrans d'attente affichés pendant le chargement d'une page (fichiers `loading.tsx`) :
 * la silhouette de la page arrive aussitôt, les données la remplacent dès qu'elles sont prêtes.
 * Utile sur les connexions lentes : on voit que l'application travaille, sans écran blanc.
 */

/** Bloc gris animé (reflet qui passe), immobile si l'utilisateur a réduit les animations. */
export function Bone({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn('rsa-shimmer rounded-sm', className)} />;
}

/** Annonce discrète aux lecteurs d'écran, une seule fois par écran d'attente. */
function Announce({ label }: { label: string }) {
  return <p role="status" aria-live="polite" className="sr-only">{label}</p>;
}

function CardBones({ rows = 6, className }: { rows?: number; className?: string }) {
  return (
    <div className={cn('flex flex-col rounded-sm border border-steel-200 bg-white', className)}>
      <div className="border-b border-steel-100 px-5 py-4"><Bone className="h-5 w-48" /></div>
      <div className="flex flex-col divide-y divide-steel-100">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="flex items-center gap-4 px-5 py-3.5">
            <Bone className="size-9 flex-none" />
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <Bone className={cn('h-4', i % 3 === 0 ? 'w-2/3' : i % 3 === 1 ? 'w-1/2' : 'w-3/5')} />
              <Bone className="h-3 w-1/3" />
            </div>
            <Bone className="hidden h-6 w-20 sm:block" />
            <Bone className="h-4 w-16" />
          </div>
        ))}
      </div>
    </div>
  );
}

function HeaderBones() {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="flex flex-col gap-2.5">
        <Bone className="h-3.5 w-40" />
        <Bone className="h-9 w-64 sm:w-80" />
        <Bone className="h-4 w-52" />
      </div>
      <Bone className="h-11 w-40" />
    </div>
  );
}

/** Back-office : liste (en-tête, filtres, tableau). Sert aussi de défaut à toutes les pages. */
export function AdminListSkeleton({ label = 'Chargement de la page…' }: { label?: string }) {
  return (
    <>
      <Announce label={label} />
      <HeaderBones />
      <div className="flex flex-wrap gap-2">
        {['w-24', 'w-28', 'w-20', 'w-32'].map((w) => <Bone key={w} className={cn('h-10', w)} />)}
      </div>
      <CardBones rows={8} />
    </>
  );
}

/** Back-office : fiche (colonne principale + colonne latérale). */
export function AdminDetailSkeleton({ label = 'Chargement de la fiche…' }: { label?: string }) {
  return (
    <>
      <Announce label={label} />
      <HeaderBones />
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="flex flex-col gap-5">
          <CardBones rows={4} />
          <CardBones rows={3} />
        </div>
        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-3 rounded-sm border border-steel-200 bg-white p-5">
            <Bone className="h-5 w-32" />
            {Array.from({ length: 5 }, (_, i) => (
              <div key={i} className="flex justify-between gap-4"><Bone className="h-4 w-24" /><Bone className="h-4 w-28" /></div>
            ))}
          </div>
          <Bone className="h-28 w-full" />
        </div>
      </div>
    </>
  );
}

/** Boutique : grille de pièces (catalogue, catégorie, recherche). */
export function ShopGridSkeleton({ label = 'Chargement des pièces…' }: { label?: string }) {
  return (
    <div className="container-rsa flex flex-col gap-6 py-6 lg:py-8">
      <Announce label={label} />
      <Bone className="h-4 w-56" />
      <div className="flex flex-col gap-3">
        <Bone className="h-11 w-72 sm:w-96" />
        <Bone className="h-4 w-24" />
      </div>
      <div className="grid gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
        <div className="hidden flex-col gap-3 lg:flex">
          {Array.from({ length: 6 }, (_, i) => <Bone key={i} className="h-10 w-full" />)}
        </div>
        <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="flex flex-col overflow-hidden rounded-sm border border-steel-200 bg-white">
              <Bone className="aspect-[4/3] w-full rounded-none" />
              <div className="flex flex-col gap-2 p-3 sm:p-4">
                <Bone className="h-3 w-1/2" />
                <Bone className="h-5 w-5/6" />
                <Bone className="h-3 w-2/3" />
                <Bone className="mt-2 h-6 w-1/2" />
                <Bone className="mt-2 h-11 w-full" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Boutique : fiche produit (galerie + achat). */
export function ShopProductSkeleton() {
  return (
    <div className="container-rsa flex flex-col gap-10 py-6 lg:py-8">
      <Announce label="Chargement de la pièce…" />
      <Bone className="h-4 w-72" />
      <div className="grid gap-8 lg:grid-cols-2 lg:gap-12">
        <Bone className="aspect-square w-full" />
        <div className="flex flex-col gap-4">
          <Bone className="h-4 w-40" />
          <Bone className="h-10 w-5/6" />
          <Bone className="h-4 w-1/2" />
          <Bone className="h-8 w-40" />
          <Bone className="h-24 w-full" />
          <Bone className="h-12 w-full" />
        </div>
      </div>
    </div>
  );
}

/** Boutique : page de contenu, compte, suivi, garage… */
export function ShopPageSkeleton() {
  return (
    <div className="container-rsa flex flex-col gap-6 py-6 lg:py-8">
      <Announce label="Chargement de la page…" />
      <Bone className="h-4 w-56" />
      <Bone className="h-11 w-72 sm:w-[28rem]" />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex flex-col gap-3 rounded-sm border border-steel-200 bg-white p-5">
          {Array.from({ length: 6 }, (_, i) => <Bone key={i} className={cn('h-4', i % 2 ? 'w-4/5' : 'w-full')} />)}
          <Bone className="mt-3 h-12 w-48" />
        </div>
        <Bone className="h-48 w-full" />
      </div>
    </div>
  );
}

/** Pages de connexion et d'inscription : carte de formulaire. */
export function AuthSkeleton() {
  return (
    <div className="flex w-full max-w-md flex-col gap-4 rounded-sm border border-steel-200 bg-white p-6 sm:p-8">
      <Announce label="Chargement…" />
      <Bone className="h-8 w-56" />
      <Bone className="h-4 w-3/4" />
      {Array.from({ length: 2 }, (_, i) => (
        <div key={i} className="flex flex-col gap-2"><Bone className="h-4 w-28" /><Bone className="h-12 w-full" /></div>
      ))}
      <Bone className="mt-2 h-12 w-full" />
    </div>
  );
}
