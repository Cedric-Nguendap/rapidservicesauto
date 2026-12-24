import { fcfa } from '@/ui/display';
import { formatNumber } from '@/platform/money';

/** « 5,9 M », « 850 k » : axes et étiquettes compacts ; la valeur exacte reste dans l'infobulle et le tableau. */
const compact = (value: bigint) => {
  const n = Number(value);
  if (Math.abs(n) >= 1_000_000) return `${formatNumber(n / 1_000_000, { maximumFractionDigits: 1 })} M`;
  if (Math.abs(n) >= 1_000) return `${formatNumber(Math.round(n / 1_000))} k`;
  return formatNumber(n);
};

/** Graduation « ronde » au-dessus du maximum (1, 2, 5 × 10^n), divisée en 3 intervalles. */
function niceMax(max: number) {
  if (max <= 0) return 3;
  const step = max / 3;
  const pow = 10 ** Math.floor(Math.log10(step));
  const nice = [1, 2, 2.5, 5, 10].find((m) => m * pow >= step)! * pow;
  return nice * 3;
}

const weekLabel = (iso: string) => new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`));

/**
 * Histogramme d'une seule série (encaissements nets par semaine), rendu côté serveur.
 * Chaque barre est focalisable et porte sa valeur exacte ; un tableau reprend toutes les valeurs.
 */
export function WeeklyBars({ weeks, title }: { weeks: { weekStart: string; amount: bigint }[]; title: string }) {
  const W = 640, H = 240, left = 44, bottom = 24, top = 22;
  const plotW = W - left - 8, plotH = H - top - bottom;
  const max = niceMax(Math.max(0, ...weeks.map((w) => Number(w.amount))));
  const slot = plotW / weeks.length;
  const barW = Math.min(36, slot - 8);
  const y = (v: number) => top + plotH - (Math.max(0, v) / max) * plotH;
  const peak = weeks.reduce((best, w, i) => (w.amount > weeks[best]!.amount ? i : best), 0);
  return (
    <figure className="flex flex-col gap-2">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title} className="h-auto w-full">
        {[0, 1, 2, 3].map((i) => {
          const v = (max / 3) * i;
          return (
            <g key={i}>
              <line x1={left} x2={W - 8} y1={y(v)} y2={y(v)} stroke="var(--color-steel-200)" strokeWidth={1} />
              <text x={left - 8} y={y(v) + 4} textAnchor="end" fontSize={11} fill="var(--color-steel-500)">{compact(BigInt(Math.round(v)))}</text>
            </g>
          );
        })}
        {weeks.map((w, i) => {
          const x = left + i * slot + (slot - barW) / 2;
          const value = Number(w.amount);
          const h = Math.max(value > 0 ? 2 : 0, y(0) - y(value));
          const label = `Semaine du ${weekLabel(w.weekStart)} : ${fcfa(w.amount)}`;
          return (
            <g key={w.weekStart} tabIndex={0} aria-label={label} className="outline-none [&:focus>rect.bar]:opacity-80 [&:hover>rect.bar]:opacity-80">
              <title>{label}</title>
              <rect x={left + i * slot} y={top} width={slot} height={plotH} fill="transparent" />
              {h > 0 && <rect className="bar" x={x} y={y(0) - h} width={barW} height={h} rx={4} fill="var(--color-blue-600)" />}
              {h > 0 && <rect x={x} y={y(0) - Math.min(4, h)} width={barW} height={Math.min(4, h)} fill="var(--color-blue-600)" />}
              {i === peak && value > 0 && <text x={x + barW / 2} y={y(value) - 6} textAnchor="middle" fontSize={11} fontWeight={700} fill="var(--color-blue-900)">{compact(w.amount)}</text>}
              {i % 2 === 0 && <text x={x + barW / 2} y={H - 6} textAnchor="middle" fontSize={11} fill="var(--color-steel-500)">{weekLabel(w.weekStart)}</text>}
            </g>
          );
        })}
      </svg>
      <details className="text-sm">
        <summary className="cursor-pointer text-blue-600">Voir les valeurs</summary>
        <table className="mt-2 w-full text-left">
          <thead><tr className="text-xs text-steel-500 uppercase"><th className="py-1 font-semibold">Semaine du</th><th className="py-1 text-right font-semibold">Encaissé net</th></tr></thead>
          <tbody>{weeks.map((w) => <tr key={w.weekStart} className="border-t border-steel-100"><td className="py-1">{weekLabel(w.weekStart)}</td><td className="py-1 text-right tabular-nums">{fcfa(w.amount)}</td></tr>)}</tbody>
        </table>
      </details>
    </figure>
  );
}
