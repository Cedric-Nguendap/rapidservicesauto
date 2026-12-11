import { Check, CircleAlert, CircleX } from 'lucide-react';
import type { AvailabilityBucket, Compat } from '@/modules/storefront';
import { cn } from '@/ui/cn';

/** Compatibilité : toujours un pictogramme et un texte, jamais la couleur seule. */
export function CompatBadge({ compat, className }: { compat: Compat; className?: string }) {
  if (!compat) return null;
  const variants = {
    verified: { icon: Check, text: 'Compatible · vérifié', tone: 'text-success-700' },
    unverified: { icon: CircleAlert, text: 'Compatibilité à confirmer', tone: 'text-yellow-800' },
    none: { icon: CircleX, text: 'Non compatible avec votre véhicule', tone: 'text-danger-700' },
  } as const;
  const { icon: Icon, text, tone } = variants[compat];
  return (
    <span className={cn('inline-flex items-center gap-1 text-sm font-semibold', tone, className)}>
      <Icon size={15} strokeWidth={2.25} aria-hidden="true" />{text}
    </span>
  );
}

export function StockStatus({ bucket, available, lowStock, leadTimeDays, suffix, className }: {
  bucket: AvailabilityBucket; available: number; lowStock: boolean; leadTimeDays: number | null; suffix?: string; className?: string;
}) {
  const state = bucket === 'out'
    ? { dot: 'bg-danger-600', tone: 'text-danger-700', text: 'Rupture de stock' }
    : bucket === 'order'
      ? { dot: 'border-2 border-blue-600 bg-transparent', tone: 'text-blue-700', text: `Sur commande${leadTimeDays ? ` · environ ${leadTimeDays} j` : ''}` }
      : lowStock
        ? { dot: 'bg-yellow-600', tone: 'text-yellow-800', text: `Plus que ${available} en stock` }
        : { dot: 'bg-success-600', tone: 'text-success-700', text: 'En stock' };
  return (
    <span className={cn('inline-flex items-center gap-2 text-sm', className)}>
      <span aria-hidden="true" className={cn('size-2.5 flex-none rounded-full', state.dot)} />
      <span className={cn('font-semibold', state.tone)}>{state.text}</span>
      {suffix && bucket === 'stock' && <span className="text-steel-700">{suffix}</span>}
    </span>
  );
}
