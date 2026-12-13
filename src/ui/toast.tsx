'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Check } from 'lucide-react';
import Link from 'next/link';
import type { Route } from 'next';

interface ToastDetail {
  message: string;
  href?: string;
  linkLabel?: string;
}
const EVENT = 'rsa:toast';

export function toast(message: string, link?: { href: string; label: string }) {
  window.dispatchEvent(new CustomEvent<ToastDetail>(EVENT, { detail: { message, href: link?.href, linkLabel: link?.label } }));
}

const FLASH_COOKIE = 'rsa_flash';

/** Message laissé par une action avant une redirection (voir platform/http/flash.ts) : affiché puis effacé. */
function takeFlash(): string | null {
  const entry = document.cookie.split('; ').find((c) => c.startsWith(`${FLASH_COOKIE}=`));
  if (!entry) return null;
  document.cookie = `${FLASH_COOKIE}=; Max-Age=0; path=/; SameSite=Lax`;
  try {
    return decodeURIComponent(entry.slice(FLASH_COOKIE.length + 1)) || null;
  } catch {
    return null;
  }
}

export function Toaster() {
  const [current, setCurrent] = useState<ToastDetail | null>(null);
  const pathname = usePathname();

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const show = (event: Event) => {
      setCurrent((event as CustomEvent<ToastDetail>).detail);
      clearTimeout(timer);
      timer = setTimeout(() => setCurrent(null), 6000);
    };
    window.addEventListener(EVENT, show);
    return () => {
      clearTimeout(timer);
      window.removeEventListener(EVENT, show);
    };
  }, []);

  // À chaque arrivée sur une page : message éventuel de l'action qui vient de rediriger ici
  // (après l'abonnement ci-dessus, pour que le message ne soit pas perdu au premier affichage).
  useEffect(() => {
    const message = takeFlash();
    if (message) toast(message);
  }, [pathname]);

  return (
    <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-4 bottom-24 z-50 flex justify-center md:bottom-8">
      {current && (
        <div className="pointer-events-auto flex max-w-lg items-center gap-3 rounded-md bg-blue-900 px-4 py-3 text-sm text-white shadow-lg">
          <span className="flex size-7 flex-none items-center justify-center rounded-full bg-success-600"><Check size={16} aria-hidden="true" /></span>
          <span className="font-semibold">{current.message}</span>
          {current.href && (
            <Link href={current.href as Route} className="ml-3 font-bold whitespace-nowrap text-yellow-500 underline" onClick={() => setCurrent(null)}>
              {current.linkLabel}
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
