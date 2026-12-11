import Link from 'next/link';
import type { Route } from 'next';
import type { ComponentProps } from 'react';
import { cn } from './cn';

export type ButtonVariant = 'primary' | 'secondary' | 'dark' | 'outline' | 'neutral' | 'white' | 'danger' | 'link';
export type ButtonSize = 'sm' | 'md' | 'lg';

const base =
  'inline-flex items-center justify-center gap-2 rounded-sm font-display font-bold uppercase tracking-[0.02em] transition-colors duration-150 ease-out-rsa disabled:cursor-not-allowed disabled:bg-steel-100 disabled:text-steel-500 disabled:border-transparent aria-disabled:pointer-events-none aria-disabled:opacity-60 no-underline text-center';

/** Règle d'accessibilité validée : texte MARINE sur orange. */
const variants: Record<ButtonVariant, string> = {
  primary: 'bg-orange-500 text-blue-900 hover:bg-orange-600 hover:text-blue-900 focus-visible:outline-blue-900',
  secondary: 'bg-blue-600 text-white hover:bg-blue-700 hover:text-white',
  dark: 'bg-blue-900 text-white hover:bg-blue-700 hover:text-white',
  outline: 'border-2 border-blue-600 bg-white text-blue-600 hover:bg-blue-100',
  neutral: 'border border-steel-300 bg-white text-steel-900 hover:bg-steel-50 font-sans normal-case font-semibold tracking-normal',
  white: 'bg-white text-blue-900 hover:bg-blue-100',
  danger: 'bg-danger-600 text-white hover:bg-danger-700 hover:text-white',
  link: 'font-sans normal-case font-semibold tracking-normal text-blue-600 underline underline-offset-2 hover:text-blue-900 px-0!',
};

const sizes: Record<ButtonSize, string> = {
  sm: 'min-h-11 sm:min-h-10 px-4 text-sm',
  md: 'min-h-12 px-5 text-base',
  lg: 'min-h-14 px-7 text-lg',
};

export const buttonClass = (variant: ButtonVariant = 'primary', size: ButtonSize = 'md', className?: string) =>
  cn(base, variants[variant], sizes[size], className);

interface StyleProps {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

export function Button({ variant, size, className, type = 'button', ...props }: StyleProps & ComponentProps<'button'>) {
  return <button type={type} className={buttonClass(variant, size, className)} {...props} />;
}

export function ButtonLink({
  variant, size, className, href, ...props
}: StyleProps & Omit<ComponentProps<'a'>, 'href'> & { href: string }) {
  const classes = buttonClass(variant, size, className);
  if (/^(https?:|mailto:|tel:|\/api\/)/.test(href)) return <a href={href} className={classes} {...props} />;
  return <Link href={href as Route} className={classes} {...(props as object)} />;
}
