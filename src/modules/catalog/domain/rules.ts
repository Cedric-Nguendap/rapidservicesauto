export const CONDITIONS = { new: 'Neuf', used: 'Occasion', refurbished: 'Reconditionné' } as const;
export type Condition = keyof typeof CONDITIONS;
export const STATUSES = { draft: 'Brouillon', published: 'Publié', archived: 'Archivé' } as const;
export type PublicationStatus = keyof typeof STATUSES;
export const AVAILABILITIES = { stock: 'Selon le stock', on_order: 'Sur commande', preorder: 'Précommande', unavailable: 'Indisponible' } as const;
export type Availability = keyof typeof AVAILABILITIES;
export const AXLES = { front: 'Avant', rear: 'Arrière' } as const;
export type Axle = keyof typeof AXLES;

/** Pictogrammes de rayon proposés à l'administrateur (dessinés dans ui/part-icon). */
export const CATEGORY_ICONS = {
  disc: 'Freinage', filter: 'Filtration', oil: 'Huiles', battery: 'Batterie', tire: 'Pneumatiques', shock: 'Suspension',
  snow: 'Climatisation', wheel: 'Accessoires', engine: 'Moteur', light: 'Éclairage', tool: 'Outillage', body: 'Carrosserie',
} as const;

export const normalizeReference = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Remise affichée sur l'étiquette, en pourcentage entier. */
export const discountPercent = (listPrice: bigint, finalPrice: bigint): number =>
  listPrice > 0n && finalPrice < listPrice ? Number(((listPrice - finalPrice) * 100n + listPrice / 2n) / listPrice) : 0;
