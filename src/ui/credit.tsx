import { cn } from './cn';

/** Mention discrète du développeur de la plateforme, sur fond bleu (pied de page du site, menu du back-office). */
export function DeveloperCredit({ className }: { className?: string }) {
  return (
    <p className={cn('text-xs text-blue-200', className)}>
      Fait par{' '}
      <a href="https://www.cedricnguendap.me" target="_blank" rel="noopener" className="font-semibold text-blue-100 no-underline hover:text-white hover:underline">Cédric Nguendap</a>
    </p>
  );
}
