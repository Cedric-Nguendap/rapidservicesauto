/** Identité affichée d'un client : règles pures, partagées par le serveur, les écrans et les tests. */

export type CustomerType = 'individual' | 'business';

export const CUSTOMER_TYPE_LABELS: Record<CustomerType, string> = { individual: 'Particulier', business: 'Professionnel' };

interface Named {
  type: CustomerType;
  name: string;
  companyName: string | null;
}

/** Nom à afficher : la raison sociale pour un professionnel, sinon le nom et prénom. */
export const customerLabel = (c: Named): string => (c.type === 'business' && c.companyName ? c.companyName : c.name);

/**
 * Personne à contacter chez un professionnel, ou null si aucune n'a été indiquée.
 * Sans contact, la fiche garde la raison sociale comme nom (le nom reste obligatoire en base).
 */
export const customerContact = (c: Named): string | null =>
  c.type === 'business' && c.companyName && c.name !== c.companyName ? c.name : null;

/**
 * Nom à enregistrer et erreurs de saisie : un particulier donne son nom, un professionnel sa raison sociale
 * (le nom du contact est alors facultatif).
 */
export function resolveCustomerName(input: { type: CustomerType; name: string | null; companyName: string | null }):
  { name: string; companyName: string | null } | { error: { field: 'name' | 'companyName'; message: string } } {
  if (input.type === 'business') {
    if (!input.companyName) return { error: { field: 'companyName', message: 'Raison sociale obligatoire' } };
    return { name: input.name || input.companyName, companyName: input.companyName };
  }
  if (!input.name) return { error: { field: 'name', message: 'Nom et prénom obligatoires' } };
  return { name: input.name, companyName: null };
}
