import { WEEKDAYS, type OpeningRange } from '@/modules/garage';

/** Horaires d'ouverture de l'atelier, jour par jour. */
export function OpeningHours({ hours }: { hours: OpeningRange[] }) {
  if (!hours.length) return null;
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
      {WEEKDAYS.map((label, i) => {
        const day = hours.filter((h) => h.weekday === i + 1);
        return (
          <div key={label} className="contents">
            <dt className="font-semibold">{label}</dt>
            <dd className="flex flex-col font-mono">
              {day.length ? day.map((h) => <span key={h.opensAt} className="whitespace-nowrap">{h.opensAt} – {h.closesAt}</span>) : <span className="font-sans text-steel-500">Fermé</span>}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
