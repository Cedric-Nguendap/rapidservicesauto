import Link from 'next/link';
import type { Route } from 'next';
import type { ReactNode } from 'react';
import { ChevronLeft, ChevronRight, CircleAlert, SearchX, type LucideIcon } from 'lucide-react';
import { format, money } from '@/platform/money';
import { BackButton } from './back-button';
import { cn } from './cn';

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'dark';

const tones: Record<Tone, string> = {
  neutral: 'bg-steel-100 text-steel-700',
  info: 'bg-blue-100 text-blue-700',
  success: 'bg-success-50 text-success-700',
  warning: 'bg-yellow-50 text-yellow-800',
  danger: 'bg-danger-50 text-danger-700',
  dark: 'bg-blue-900 text-white',
};

export function Pill({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={cn('inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold whitespace-nowrap', tones[tone])}>{children}</span>;
}

/** Étiquette produit (promo, nouveau). Coin usiné uniquement sur la promo. */
export function Tag({ kind, children }: { kind: 'promo' | 'new' | 'info'; children: ReactNode }) {
  return (
    <span className={cn('inline-flex items-center px-2.5 py-1 font-display text-sm font-bold', {
      'chamfer-sm bg-yellow-500 text-blue-900': kind === 'promo',
      'bg-blue-900 text-white uppercase': kind === 'new',
      'rounded-sm bg-blue-100 text-xs text-blue-700 font-sans': kind === 'info',
    })}>{children}</span>
  );
}

export function Price({ amount, was, size = 'md', className }: { amount: bigint | string; was?: bigint | string | null; size?: 'sm' | 'md' | 'lg'; className?: string }) {
  const text = (v: bigint | string) => format(money(v), { withSymbol: false });
  return (
    <span className={cn('inline-flex flex-wrap items-baseline gap-x-2', className)}>
      <span className={cn('font-display font-bold text-blue-900 tabular-nums', { 'text-lg': size === 'sm', 'text-2xl': size === 'md', 'text-4xl sm:text-5xl': size === 'lg' })}>
        {text(amount)} <span className="text-[0.55em]">FCFA</span>
      </span>
      {was != null && <s className="text-sm text-steel-500"><span className="sr-only">Ancien prix : </span>{text(was)}</s>}
    </span>
  );
}

export const fcfa = (v: bigint | string) => format(money(v));

export function Card({ title, action, children, className }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('flex min-w-0 flex-col gap-4 rounded-md border border-steel-200 bg-white p-5', className)}>
      {(title || action) && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          {title && <h2 className="font-display text-xl font-bold uppercase">{title}</h2>}
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function PageHeader({ title, subtitle, children }: { title: ReactNode; subtitle?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="flex min-w-0 flex-col gap-1">
        <h1 className="font-display text-3xl leading-none font-bold text-blue-900 uppercase sm:text-4xl">{title}</h1>
        {subtitle && <div className="text-sm text-steel-500">{subtitle}</div>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

export function Alert({ tone = 'info', title, children }: { tone?: 'info' | 'success' | 'warning' | 'danger'; title?: ReactNode; children?: ReactNode }) {
  return (
    <div className={cn('flex gap-3 rounded-md border px-4 py-3 text-sm', {
      'border-blue-200 bg-blue-50 text-blue-900': tone === 'info',
      'border-success-200 bg-success-50 text-success-700': tone === 'success',
      'border-yellow-200 bg-yellow-50 text-yellow-800': tone === 'warning',
      'border-danger-200 bg-danger-50 text-danger-700': tone === 'danger',
    })}>
      <CircleAlert size={20} strokeWidth={1.75} className="flex-none" aria-hidden="true" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">{title && <strong>{title}</strong>}{children}</div>
    </div>
  );
}

export function EmptyState({ title, children, icon: Icon = SearchX, action }: { title: string; children?: ReactNode; icon?: LucideIcon; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-md border border-dashed border-steel-300 bg-white px-6 py-12 text-center">
      <Icon size={36} strokeWidth={1.5} className="text-blue-600" aria-hidden="true" />
      <p className="font-display text-xl font-bold">{title}</p>
      {children && <div className="max-w-md text-sm text-steel-700">{children}</div>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

export interface Column<T> {
  header: string;
  cell: (row: T) => ReactNode;
  align?: 'right';
  /** Colonne principale : sert de titre de carte sur mobile. */
  primary?: boolean;
}

/** Tableau d'administration ; devient une liste de cartes sur mobile (maquette Navigation). */
export function DataTable<T>({ rows, columns, rowKey, empty = 'Aucun élément' }: { rows: T[]; columns: Column<T>[]; rowKey: (row: T) => string; empty?: ReactNode }) {
  if (rows.length === 0) return typeof empty === 'string' ? <EmptyState title={empty} /> : empty;
  return (
    <div className="overflow-x-auto rounded-md border border-steel-200 bg-white">
      <table className="w-full border-collapse text-sm max-md:block">
        <thead className="max-md:sr-only">
          <tr className="text-left text-xs tracking-wider text-steel-500 uppercase">
            {columns.map((c) => <th key={c.header} scope="col" className={cn('border-b border-steel-200 px-4 py-3 font-semibold', c.align === 'right' && 'text-right')}>{c.header}</th>)}
          </tr>
        </thead>
        <tbody className="max-md:block">
          {rows.map((row) => (
            <tr key={rowKey(row)} className="border-b border-steel-100 last:border-0 hover:bg-steel-50 max-md:flex max-md:flex-col max-md:gap-1 max-md:p-4">
              {columns.map((c) => (
                <td key={c.header} className={cn('px-4 py-3 align-middle max-md:flex max-md:justify-between max-md:gap-4 max-md:p-0 max-md:text-right', c.align === 'right' && 'text-right tabular-nums', c.primary && 'font-semibold max-md:text-left max-md:text-base')}>
                  {!c.primary && <span className="text-steel-500 md:hidden">{c.header}</span>}
                  <span className="min-w-0">{c.cell(row)}</span>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Pagination({ page, pageCount, hrefFor }: { page: number; pageCount: number; hrefFor: (page: number) => string }) {
  if (pageCount <= 1) return null;
  const pages = [...new Set([1, page - 1, page, page + 1, pageCount])].filter((p) => p >= 1 && p <= pageCount);
  const item = 'flex size-11 items-center justify-center rounded-sm border border-steel-300 bg-white font-semibold text-steel-900 no-underline hover:bg-blue-50';
  return (
    <nav aria-label="Pagination" className="flex flex-wrap items-center justify-center gap-1.5">
      {page > 1 && <Link className={item} aria-label="Page précédente" href={hrefFor(page - 1) as Route}><ChevronLeft size={18} /></Link>}
      {pages.map((p, i) => (
        <span key={p} className="flex items-center gap-1.5">
          {i > 0 && p - pages[i - 1]! > 1 && <span className="px-1 text-steel-500">…</span>}
          <Link href={hrefFor(p) as Route} aria-current={p === page ? 'page' : undefined} className={cn(item, p === page && 'border-blue-900 bg-blue-900 text-white hover:bg-blue-900')}>{p}</Link>
        </span>
      ))}
      {page < pageCount && <Link className={item} aria-label="Page suivante" href={hrefFor(page + 1) as Route}><ChevronRight size={18} /></Link>}
    </nav>
  );
}

/**
 * Fil d'Ariane, précédé d'un bouton « Retour » vers la page précédente (ou, à défaut, la page parente).
 * `back={false}` le masque.
 */
export function Breadcrumbs({ items, back = true }: { items: { label: string; href?: string }[]; back?: boolean }) {
  const parent = back ? items.filter((i) => i.href).at(-1) : undefined;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      {parent && <BackButton href={parent.href!} />}
    <nav aria-label="Fil d'Ariane" className="text-sm">
      <ol className="flex flex-wrap gap-x-2 gap-y-1">
        {items.map((item, i) => (
          <li key={i} className="flex gap-2">
            {i > 0 && <span className="text-steel-500" aria-hidden="true">/</span>}
            {item.href ? <Link href={item.href as Route} className="text-blue-600 underline">{item.label}</Link> : <span aria-current="page" className="font-semibold">{item.label}</span>}
          </li>
        ))}
      </ol>
    </nav>
    </div>
  );
}

export function Details({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="flex flex-col text-sm">
      {items.filter(([, v]) => v !== null && v !== undefined && v !== '').map(([k, v]) => (
        <div key={k} className="flex justify-between gap-6 border-b border-steel-100 py-2.5 last:border-0">
          <dt className="text-steel-500">{k}</dt><dd className="min-w-0 text-right font-semibold break-words">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function TabLinks({ items, current }: { items: { href: string; label: string }[]; current: string }) {
  return (
    <nav className="flex gap-1 overflow-x-auto border-b border-steel-200">
      {items.map((t) => (
        <Link key={t.href} href={t.href as Route} aria-current={t.href === current ? 'page' : undefined}
          className={cn('border-b-3 px-3 py-2.5 text-sm font-semibold whitespace-nowrap no-underline', t.href === current ? 'border-blue-600 text-blue-600' : 'border-transparent text-steel-700 hover:text-blue-600')}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn('animate-pulse rounded-sm bg-steel-100', className)} />;
}

const dateFmt = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeZone: 'Africa/Libreville' });
const dateTimeFmt = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Libreville' });
const timeFmt = new Intl.DateTimeFormat('fr-FR', { timeStyle: 'short', timeZone: 'Africa/Libreville' });
export const formatDate = (d: Date | null | undefined) => (d ? dateFmt.format(d) : '—');
export const formatDateTime = (d: Date | null | undefined) => (d ? dateTimeFmt.format(d) : '—');
export const formatTime = (d: Date | null | undefined) => (d ? timeFmt.format(d) : '—');
