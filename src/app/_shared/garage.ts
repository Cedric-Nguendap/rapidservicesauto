import type { GarageService } from '@/modules/garage';
import { fcfa } from '@/ui/display';

/** Tarif affiché d'une prestation : « 25 000 FCFA », « À partir de 25 000 FCFA » ou « Sur devis ». */
export const priceLabel = (s: Pick<GarageService, 'pricingType' | 'price'>) =>
  s.pricingType === 'on_quote' || s.price === null ? 'Sur devis' : `${s.pricingType === 'indicative' ? 'À partir de ' : ''}${fcfa(s.price)}`;
