import type { AppointmentStatus, GarageService } from '@/modules/garage';
import { withVat } from '@/platform/money/tax';
import { fcfa, type Tone } from '@/ui/display';

/**
 * Tarif affiché d'une prestation : « 25 000 FCFA », « À partir de 25 000 FCFA » ou « Sur devis ».
 * `vatRateBps` : en boutique, le tarif saisi (hors taxes) est affiché TVA comprise quand elle est activée.
 */
export const priceLabel = (s: Pick<GarageService, 'pricingType' | 'price'>, vatRateBps: number | null = null) =>
  s.pricingType === 'on_quote' || s.price === null ? 'Sur devis' : `${s.pricingType === 'indicative' ? 'À partir de ' : ''}${fcfa(withVat(s.price, vatRateBps))}`;

/** Couleur de la pastille de statut d'un rendez-vous. */
export const STATUS_TONES: Record<AppointmentStatus, Tone> = {
  requested: 'warning', proposed: 'warning', confirmed: 'success', checked_in: 'info', completed: 'neutral', cancelled: 'neutral', refused: 'danger', no_show: 'danger',
};
