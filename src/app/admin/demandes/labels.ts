import type { RequestStatus } from '@/modules/requests';
import type { Tone } from '@/ui/display';

export const STATUS_TONE: Record<RequestStatus, Tone> = { new: 'info', in_progress: 'warning', answered: 'success', closed: 'neutral' };
