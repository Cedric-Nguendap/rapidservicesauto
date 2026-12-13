'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Image from 'next/image';
import { Package } from 'lucide-react';
import { cn } from '@/ui/cn';

/**
 * Onglets accessibles (flèches gauche/droite) ; le contenu est rendu côté serveur.
 * Un lien `#<id>` (ex. `#avis`) ouvre l'onglet correspondant et le fait défiler à l'écran.
 */
export function ProductTabs({ items }: { items: { id: string; label: string; content: ReactNode }[] }) {
  const [current, setCurrent] = useState(items[0]?.id);
  const ids = items.map((i) => i.id).join('|');
  useEffect(() => {
    const open = () => {
      const target = decodeURIComponent(window.location.hash.slice(1));
      if (!ids.split('|').includes(target)) return;
      setCurrent(target);
      requestAnimationFrame(() => document.getElementById(`onglet-${target}`)?.scrollIntoView({ block: 'start' }));
    };
    open();
    window.addEventListener('hashchange', open);
    return () => window.removeEventListener('hashchange', open);
  }, [ids]);
  const move = (delta: number) => {
    const index = items.findIndex((i) => i.id === current);
    const next = items[(index + delta + items.length) % items.length]!;
    setCurrent(next.id);
    document.getElementById(`onglet-${next.id}`)?.focus();
  };
  return (
    <div>
      <div role="tablist" aria-label="Informations produit" className="flex gap-6 overflow-x-auto border-b border-steel-200"
        onKeyDown={(e) => { if (e.key === 'ArrowRight') move(1); if (e.key === 'ArrowLeft') move(-1); }}>
        {items.map((t) => (
          <button key={t.id} id={`onglet-${t.id}`} role="tab" type="button" aria-selected={t.id === current} aria-controls={`panneau-${t.id}`}
            tabIndex={t.id === current ? 0 : -1} onClick={() => setCurrent(t.id)}
            className={cn('-mb-px min-h-12 border-b-3 font-display text-lg font-bold whitespace-nowrap uppercase',
              t.id === current ? 'border-blue-600 text-blue-600' : 'border-transparent text-steel-700 hover:text-blue-600')}>
            {t.label}
          </button>
        ))}
      </div>
      {items.map((t) => (
        <div key={t.id} id={`panneau-${t.id}`} role="tabpanel" aria-labelledby={`onglet-${t.id}`} hidden={t.id !== current} className="pt-6">{t.content}</div>
      ))}
    </div>
  );
}

export function Gallery({ images, name, badge }: { images: { url: string; alt: string | null }[]; name: string; badge?: ReactNode }) {
  const [index, setIndex] = useState(0);
  const image = images[index];
  return (
    <div className="flex flex-col gap-3">
      <div className="relative aspect-square overflow-hidden rounded-sm border border-steel-200 bg-steel-50 bg-[linear-gradient(var(--color-steel-100)_1px,transparent_1px),linear-gradient(90deg,var(--color-steel-100)_1px,transparent_1px)] bg-[size:24px_24px]">
        {image
          ? <Image src={image.url} alt={image.alt || name} fill priority sizes="(min-width: 1024px) 600px, 100vw" className="object-contain p-6" />
          : <div className="absolute inset-0 flex items-center justify-center"><Package size={120} strokeWidth={0.75} className="text-blue-600" aria-label="Photo à venir" /></div>}
        {badge && <div className="absolute top-4 left-4">{badge}</div>}
      </div>
      {images.length > 1 && (
        <ul className="grid grid-cols-5 gap-2">
          {images.map((img, i) => (
            <li key={img.url}>
              <button type="button" onClick={() => setIndex(i)} aria-label={`Photo ${i + 1} sur ${images.length}`} aria-pressed={i === index}
                className={cn('relative block aspect-square w-full overflow-hidden rounded-sm border-2 bg-steel-50', i === index ? 'border-blue-600' : 'border-steel-200')}>
                <Image src={img.url} alt="" fill sizes="120px" className="object-contain p-1.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
