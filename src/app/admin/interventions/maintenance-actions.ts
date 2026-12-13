'use server';

import { z } from 'zod';
import { closeMaintenance, planMaintenance } from '@/modules/interventions';
import { parseForm, type ActionState } from '@/platform/http/action';
import { f } from '@/platform/validation';
import { staffAction } from '../action';

/** Entretien à prévoir sur un véhicule (depuis l'intervention ou le carnet du véhicule). */
export async function planMaintenanceAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const input = parseForm(z.object({
      vehicleId: f.id(), interventionId: f.optId(), task: f.text(160), dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date attendue'),
      dueMileage: z.preprocess((v) => (v === '' || v == null ? null : Number(v)), z.number().nullable()),
    }), form);
    await planMaintenance(actor, input.vehicleId, input);
    return 'Entretien planifié : le client sera prévenu avant l’échéance.';
  });
}

export async function closeMaintenanceAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const { id, status } = parseForm(z.object({ id: f.id(), status: z.enum(['done', 'cancelled']) }), form);
    await closeMaintenance(actor, id, status);
    return status === 'done' ? 'Entretien marqué réalisé.' : 'Échéance annulée.';
  });
}
