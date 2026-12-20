/**
 * Catalogue des permissions et matrice par défaut des rôles.
 * Référence : maquette « Navigation et organisation » (matrice validée) et cahier des charges §4.
 * « Accès limité » = lecture seule (`.read`) ou périmètre restreint (`.assigned`).
 */
export const PERMISSIONS = {
  'dashboard.read': 'Voir le tableau de bord',
  'alerts.all': 'Recevoir toutes les alertes, y compris celles des autres (administrateurs)',
  'reports.finance': 'Voir les indicateurs financiers et exporter les rapports',
  'orders.read': 'Voir les commandes',
  'orders.manage': 'Traiter les commandes',
  'payments.read': 'Voir les paiements',
  'payments.collect': 'Encaisser (caisse, livraison)',
  'payments.manage': 'Rembourser et rapprocher les paiements',
  'deliveries.assigned': 'Voir et traiter ses livraisons',
  'deliveries.manage': 'Gérer les livraisons, zones et tarifs',
  'customers.read': 'Voir les clients',
  'customers.manage': 'Gérer les clients',
  'requests.manage': 'Traiter les demandes clients',
  'catalog.read': 'Voir le catalogue',
  'catalog.manage': 'Gérer le catalogue et les véhicules',
  'stock.read': 'Voir le stock',
  'stock.manage': 'Gérer le stock et les inventaires',
  'purchasing.read': 'Voir les fournisseurs et achats',
  'purchasing.manage': 'Gérer les fournisseurs et achats',
  'promotions.manage': 'Gérer promotions, coupons et fidélité',
  'garage.read': 'Voir les rendez-vous (mécanicien : seulement ceux de ses interventions)',
  'garage.manage': 'Gérer prestations, planning et rendez-vous',
  'quotes.read': 'Voir les devis',
  'quotes.manage': 'Établir et envoyer des devis',
  'interventions.assigned': 'Voir et traiter ses interventions',
  'interventions.manage': 'Gérer toutes les interventions',
  'invoices.read': 'Voir les factures',
  'invoices.manage': 'Émettre factures et avoirs',
  'content.edit': 'Rédiger les contenus (brouillons)',
  'content.manage': 'Publier les contenus et modérer les avis',
  'staff.read': 'Voir le personnel',
  'staff.manage': 'Gérer le personnel, les rôles et les droits',
  'settings.read': 'Voir les paramètres',
  'settings.manage': 'Modifier les paramètres et notifications',
  'audit.read': "Consulter le journal d'audit",
} as const;

export type Permission = keyof typeof PERMISSIONS;
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];

export const SUPER_ADMIN = 'super_admin';

const without = (...excluded: Permission[]) => ALL_PERMISSIONS.filter((p) => !excluded.includes(p));

export const DEFAULT_ROLES: Record<string, { name: string; description: string; permissions: Permission[] }> = {
  [SUPER_ADMIN]: {
    name: 'Super administrateur',
    description: 'Accès global, rôles, paramètres et audit',
    permissions: ALL_PERMISSIONS,
  },
  admin: {
    name: 'Administrateur',
    description: 'Gestion quotidienne de tous les modules',
    permissions: without('staff.manage', 'settings.manage', 'audit.read'),
  },
  sales_manager: {
    name: 'Responsable commercial',
    description: 'Catalogue, promotions, commandes, clients et demandes',
    permissions: [
      'dashboard.read', 'orders.read', 'orders.manage', 'payments.read', 'payments.collect',
      'deliveries.manage', 'customers.read', 'customers.manage', 'requests.manage', 'catalog.read',
      'catalog.manage', 'stock.read', 'promotions.manage', 'quotes.read', 'invoices.read', 'content.edit',
    ],
  },
  stock_manager: {
    name: 'Gestionnaire de stock',
    description: 'Stocks, inventaires, fournisseurs et approvisionnements',
    permissions: [
      'dashboard.read', 'orders.read', 'catalog.read', 'stock.read', 'stock.manage', 'purchasing.read',
      'purchasing.manage',
    ],
  },
  garage_manager: {
    name: 'Responsable garage',
    description: 'Prestations, planning, rendez-vous, devis et interventions',
    permissions: [
      'dashboard.read', 'customers.read', 'requests.manage', 'stock.read', 'garage.read', 'garage.manage',
      'quotes.read', 'quotes.manage', 'interventions.manage', 'invoices.read',
    ],
  },
  mechanic: {
    name: 'Mécanicien',
    description: 'Interventions affectées uniquement',
    permissions: ['stock.read', 'garage.read', 'interventions.assigned'],
  },
  accountant: {
    name: 'Comptable',
    description: 'Ventes, paiements, remboursements, factures et rapports',
    permissions: [
      'dashboard.read', 'reports.finance', 'orders.read', 'payments.read', 'payments.collect', 'payments.manage',
      'customers.read', 'stock.read', 'purchasing.read', 'quotes.read', 'invoices.read', 'invoices.manage',
    ],
  },
  driver: {
    name: 'Livreur',
    description: 'Livraisons affectées et encaissement à la livraison',
    permissions: ['deliveries.assigned'],
  },
};
