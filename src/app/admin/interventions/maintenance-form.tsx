import { ActionForm, SubmitButton, TextField } from '@/ui/form';
import { planMaintenanceAction } from './maintenance-actions';

/** Formulaire « entretien à prévoir » : depuis le carnet du véhicule ou depuis l'intervention. */
export function PlanMaintenanceForm({ vehicleId, interventionId }: { vehicleId: string; interventionId?: string }) {
  return (
    <ActionForm action={planMaintenanceAction} success="toast" resetOnSuccess className="gap-3">
      <input type="hidden" name="vehicleId" value={vehicleId} />
      {interventionId && <input type="hidden" name="interventionId" value={interventionId} />}
      <TextField label="Entretien à prévoir" name="task" required maxLength={160} placeholder="Vidange et filtre à huile" />
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label="Échéance" name="dueDate" type="date" required />
        <TextField label="Ou au kilométrage (facultatif)" name="dueMileage" type="number" min={1} inputMode="numeric" />
      </div>
      <SubmitButton variant="secondary" className="self-start">Planifier</SubmitButton>
    </ActionForm>
  );
}
