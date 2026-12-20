import { can, type Actor } from '@/platform/rbac';
import type { Permission } from '@/platform/rbac/permissions';

export interface NavItem {
  href: string;
  label: string;
  anyOf: Permission[];
  counter?: 'orders' | 'stock' | 'appointments' | 'quotes' | 'interventions' | 'requests' | 'deliveries' | 'myDeliveries' | 'reviews' | 'returns';
  /** Écran prévu par la maquette mais pas encore livré : masqué du menu jusqu'à son lot. */
  upcoming?: true;
}

/** Organisation validée sur la maquette « Navigation et organisation ». */
/** Entrées visibles : celles dont l'écran est livré (voir `upcoming`). */
export const isAvailable = (item: NavItem) => !item.upcoming;

export const ADMIN_NAV: { label: string; items: NavItem[] }[] = [
  { label: 'Pilotage', items: [
    { href: '/admin', label: 'Tableau de bord', anyOf: ['dashboard.read'] },
    { href: '/admin/rapports', label: 'Rapports et exports', anyOf: ['reports.finance'] },
    { href: '/admin/hors-ligne', label: 'Hors ligne', anyOf: ['orders.manage', 'stock.read', 'catalog.read', 'customers.read', 'garage.read', 'interventions.manage', 'interventions.assigned'] },
  ] },
  { label: 'Ventes', items: [
    { href: '/admin/commandes', label: 'Commandes', anyOf: ['orders.read'], counter: 'orders' },
    { href: '/admin/retours', label: 'Retours', anyOf: ['orders.read'], counter: 'returns' },
    { href: '/admin/paiements', label: 'Paiements', anyOf: ['payments.read'] },
    { href: '/admin/livraisons', label: 'Livraisons', anyOf: ['deliveries.manage'], counter: 'deliveries' },
    { href: '/admin/tournees', label: 'Mes livraisons', anyOf: ['deliveries.assigned'], counter: 'myDeliveries' },
    { href: '/admin/clients', label: 'Clients', anyOf: ['customers.read'] },
    { href: '/admin/demandes', label: 'Demandes clients', anyOf: ['requests.manage'], counter: 'requests' },
  ] },
  { label: 'Catalogue et stock', items: [
    { href: '/admin/produits', label: 'Produits', anyOf: ['catalog.read'] },
    { href: '/admin/categories', label: 'Catégories et marques', anyOf: ['catalog.read'] },
    { href: '/admin/vehicules', label: 'Véhicules', anyOf: ['catalog.read'] },
    { href: '/admin/stock', label: 'Stock', anyOf: ['stock.read'], counter: 'stock' },
    { href: '/admin/fournisseurs', label: 'Fournisseurs et achats', anyOf: ['purchasing.read', 'purchasing.manage'] },
    { href: '/admin/promotions', label: 'Promotions', anyOf: ['promotions.manage'] },
  ] },
  { label: 'Garage', items: [
    { href: '/admin/planning', label: 'Planning', anyOf: ['garage.manage'] },
    { href: '/admin/rendez-vous', label: 'Rendez-vous', anyOf: ['garage.read'], counter: 'appointments' },
    { href: '/admin/devis', label: 'Devis', anyOf: ['quotes.read'], counter: 'quotes' },
    { href: '/admin/interventions', label: 'Interventions', anyOf: ['interventions.manage'], counter: 'interventions' },
    { href: '/admin/atelier', label: 'Mes interventions', anyOf: ['interventions.assigned'], counter: 'interventions' },
    { href: '/admin/prestations', label: 'Prestations', anyOf: ['garage.manage'] },
    { href: '/admin/factures', label: 'Factures', anyOf: ['invoices.read'] },
  ] },
  { label: 'Administration', items: [
    { href: '/admin/contenus', label: 'Contenus et pages', anyOf: ['content.edit', 'content.manage'] },
    { href: '/admin/avis', label: 'Avis clients', anyOf: ['content.manage'], counter: 'reviews' },
    { href: '/admin/notifications', label: 'Notifications', anyOf: ['settings.read'] },
    { href: '/admin/personnel', label: 'Personnel et rôles', anyOf: ['staff.read'] },
    { href: '/admin/parametres', label: 'Paramètres', anyOf: ['settings.read'] },
    { href: '/admin/audit', label: "Journal d'audit", anyOf: ['audit.read'] },
  ] },
];

/** Page d'accueil d'une personne sans tableau de bord : son espace de travail, sinon le premier écran permis. */
export function homeFor(actor: Actor): string {
  const allowed = ADMIN_NAV.flatMap((g) => g.items).filter((i) => isAvailable(i) && can(actor, ...i.anyOf)).map((i) => i.href);
  return ['/admin/tournees', '/admin/atelier'].find((href) => allowed.includes(href)) ?? allowed.find((href) => href !== '/admin/hors-ligne') ?? allowed[0] ?? '/admin/mon-compte';
}

export const CREATE_LINKS: NavItem[] = [
  { href: '/admin/commandes/nouvelle', label: 'Commande', anyOf: ['orders.manage'] },
  { href: '/admin/produits/nouveau', label: 'Produit', anyOf: ['catalog.manage'] },
  { href: '/admin/clients/nouveau', label: 'Client', anyOf: ['customers.manage', 'garage.manage'] },
  { href: '/admin/rendez-vous/nouveau', label: 'Rendez-vous', anyOf: ['garage.manage'] },
  { href: '/admin/devis/nouveau', label: 'Devis', anyOf: ['quotes.manage'] },
  { href: '/admin/interventions/nouvelle', label: 'Intervention', anyOf: ['interventions.manage'] },
];
