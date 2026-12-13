import { Star } from 'lucide-react';
import { cn } from './cn';

const FIVE = [0, 1, 2, 3, 4];

/** Note sur 5 en étoiles (remplissage proportionnel, demi-étoiles comprises). */
export function Stars({ value, size = 16, className }: { value: number; size?: number; className?: string }) {
  const percent = Math.max(0, Math.min(100, (value / 5) * 100));
  const row = (cls: string) => FIVE.map((i) => <Star key={i} size={size} strokeWidth={1.75} fill="currentColor" className={cls} aria-hidden="true" />);
  return (
    <span role="img" aria-label={`Note : ${value.toLocaleString('fr-FR')} sur 5`} className={cn('relative inline-flex w-fit flex-none', className)}>
      <span className="flex text-steel-200">{row('flex-none')}</span>
      <span className="absolute inset-y-0 left-0 flex overflow-hidden text-yellow-500" style={{ width: `${percent}%` }}>{row('flex-none')}</span>
    </span>
  );
}

export const formatRating = (value: number) => value.toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
