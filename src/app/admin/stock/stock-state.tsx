import { Pill } from '@/ui/display';

export function stockState(available: number, threshold: number | null) {
  if (available <= 0) return <Pill tone="danger">Rupture</Pill>;
  if (threshold !== null && available <= threshold) return <Pill tone="warning">Sous le seuil</Pill>;
  return <Pill tone="success">En stock</Pill>;
}
