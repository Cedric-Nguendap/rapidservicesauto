import { Search } from 'lucide-react';

export function SearchBox({ label, placeholder, value, onChange }: { label: string; placeholder: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="relative block">
      <span className="sr-only">{label}</span>
      <Search size={18} strokeWidth={1.75} aria-hidden="true" className="absolute top-1/2 left-3 -translate-y-1/2 text-steel-500" />
      <input type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="min-h-12 w-full rounded-sm border border-steel-300 bg-white pr-3 pl-10" />
    </label>
  );
}
