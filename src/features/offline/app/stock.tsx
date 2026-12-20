'use client';

import { useState, type FormEvent } from 'react';
import { searchLocal, type OfflineProduct, type OfflineSnapshot } from '@/modules/offline/domain/operations';
import { Button } from '@/ui/button';
import { Alert, Card, DataTable, fcfa } from '@/ui/display';
import { SelectField, TextField } from '@/ui/form';
import type { Submit } from './offline-app';
import { productFields } from './sale';
import { SearchBox } from './search-box';

/** Consultation des prix et du stock, entrées et sorties motivées. */
export function StockTab({ snapshot, stock, submit }: { snapshot: OfflineSnapshot; stock: Map<string, number>; submit: Submit }) {
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState<OfflineProduct | null>(null);
  return (
    <>
      <Card title="Produits et stock">
        <SearchBox label="Rechercher un produit" placeholder="Nom, SKU, code-barres, référence OEM" value={q} onChange={setQ} />
        <p className="text-sm text-steel-700">Stock connu à la dernière copie, corrigé de vos saisies. Les autres postes hors ligne ne sont pas comptés.</p>
      </Card>
      {selected && <Movement key={selected.id} product={selected} available={stock.get(selected.id) ?? 0} submit={submit} onDone={() => setSelected(null)} />}
      <DataTable rows={searchLocal(snapshot.products, q, productFields, 50)} rowKey={(p) => p.id} empty="Aucun produit ne correspond." columns={[
        { header: 'Produit', primary: true, cell: (p) => <>{p.name}{p.label && ` — ${p.label}`}</> },
        { header: 'SKU', cell: (p) => <span className="font-mono text-sm">{p.sku}</span> },
        { header: 'Prix', align: 'right', cell: (p) => fcfa(p.price) },
        { header: 'Stock', align: 'right', cell: (p) => (p.inStock ? stock.get(p.id) : 'Sur commande') },
        ...(snapshot.allowed.stock ? [{
          header: 'Mouvement', cell: (p: OfflineProduct) => (p.inStock ? <Button variant="neutral" size="sm" onClick={() => { setSelected(p); window.scrollTo({ top: 0 }); }}>Entrée ou sortie</Button> : '—'),
        }] : []),
      ]} />
    </>
  );
}

function Movement({ product, available, submit, onDone }: { product: OfflineProduct; available: number; submit: Submit; onDone: () => void }) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const quantity = Number(form.get('quantity'));
    const reason = String(form.get('reason')).trim();
    const out = form.get('direction') === 'out';
    const found: Record<string, string> = {};
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100_000) found.quantity = 'Nombre entier attendu';
    else if (out && quantity > available) found.quantity = `Seulement ${available} en stock`;
    if (!reason) found.reason = 'Motif obligatoire';
    setErrors(found);
    if (Object.keys(found).length) return;
    try {
      await submit('stock', { variantId: product.id, name: product.name, quantity: out ? -quantity : quantity, reason });
      onDone();
    } catch {
      setErrors({ form: 'Mouvement NON enregistré : l’appareil n’a pas pu l’écrire. Réessayez.' });
    }
  };
  return (
    <Card title={product.name} action={<Button variant="link" size="sm" onClick={onDone}>Fermer</Button>}>
      <form onSubmit={save} noValidate className="grid items-start gap-4 sm:grid-cols-2">
        <SelectField label="Sens" name="direction" options={[{ value: 'in', label: 'Entrée' }, { value: 'out', label: 'Sortie' }]} />
        <TextField label="Quantité" name="quantity" type="number" inputMode="numeric" min={1} required error={errors.quantity} hint={`${available} en stock`} />
        <TextField label="Motif" name="reason" maxLength={300} required error={errors.reason} className="sm:col-span-2" />
        {errors.form && <div className="sm:col-span-2"><Alert tone="danger">{errors.form}</Alert></div>}
        <Button type="submit" className="justify-self-start">Enregistrer</Button>
      </form>
    </Card>
  );
}
