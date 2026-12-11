import { Battery, Car, CircleDot, Disc3, Droplet, Filter, Lightbulb, type LucideIcon, Snowflake, SprayCan, Wrench, Cog } from 'lucide-react';

/** Pictogrammes des rayons (trait 1,75 comme le design system). */
const ICONS: Record<string, LucideIcon> = {
  disc: Disc3, filter: Filter, oil: Droplet, battery: Battery, tire: CircleDot, shock: SprayCan, snow: Snowflake,
  wheel: Car, engine: Cog, light: Lightbulb, tool: Wrench, body: Car,
};

export function PartIcon({ name, size = 28, className }: { name: string | null; size?: number; className?: string }) {
  const Icon = (name && ICONS[name]) || Wrench;
  return <Icon size={size} strokeWidth={1.75} className={className ?? 'text-blue-600'} aria-hidden="true" />;
}
