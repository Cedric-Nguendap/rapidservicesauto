export const PROMOTION_TABS = [
  { href: '/admin/promotions', label: 'Promotions' },
  { href: '/admin/promotions/codes', label: 'Codes promo' },
  { href: '/admin/promotions/newsletter', label: 'Newsletter' },
];
export const STATUS = {
  inactive: { label: 'Désactivée', tone: 'neutral' }, scheduled: { label: 'Programmée', tone: 'info' },
  running: { label: 'En cours', tone: 'success' }, ended: { label: 'Terminée', tone: 'neutral' },
} as const;
