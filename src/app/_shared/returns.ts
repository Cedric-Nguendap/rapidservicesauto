import type { ReturnStatus } from '@/modules/sales';

export const RETURN_TONES: Record<ReturnStatus, 'neutral' | 'info' | 'success' | 'warning' | 'danger'> = {
  requested: 'warning', approved: 'info', rejected: 'danger', received: 'info', refunded: 'success', closed: 'neutral',
};
