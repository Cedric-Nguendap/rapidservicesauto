import type { ReactNode } from 'react';

export function AuthTitle({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <h1 className="font-display text-4xl leading-none font-bold text-blue-900 uppercase">{title}</h1>
      {children && <p className="text-steel-700">{children}</p>}
    </div>
  );
}
