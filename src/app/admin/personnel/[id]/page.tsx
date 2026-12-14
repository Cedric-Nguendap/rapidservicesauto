import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { listRoles, listStaff } from '@/modules/identity';
import { requireStaff } from '@/modules/identity/session';
import { can } from '@/platform/rbac';
import { Breadcrumbs, Card, Details, formatDateTime, PageHeader } from '@/ui/display';
import { ActionButton, ActionForm, SubmitButton, SwitchField } from '@/ui/form';
import { resendInvitationAction, resetTwoFactorAction, updateStaffAction } from '../actions';
import { StaffFields } from '../staff-fields';

export const metadata: Metadata = { title: 'Membre du personnel' };

export default async function StaffMemberPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireStaff('staff.read');
  const { id } = await params;
  const [staff, roles] = await Promise.all([listStaff(actor), listRoles(actor)]);
  const member = staff.find((s) => s.id === id);
  if (!member) notFound();
  return (
    <>
      <Breadcrumbs items={[{ label: 'Personnel', href: '/admin/personnel' }, { label: member.name }]} />
      <PageHeader title={member.name} subtitle={member.email} />
      <div className="grid items-start gap-5 lg:grid-cols-[2fr_1fr]">
        <Card title="Accès">
          {can(actor, 'staff.manage') ? (
            <ActionForm action={updateStaffAction} success="toast">
              <input type="hidden" name="id" value={id} />
              <StaffFields roles={roles} staff={member} />
              <SwitchField label="Accès désactivé" name="suspended" defaultChecked={member.status === 'suspended'} hint="Ferme immédiatement toutes ses sessions." />
              <SubmitButton className="self-start">Enregistrer</SubmitButton>
            </ActionForm>
          ) : <p>{member.roles.map((r) => r.name).join(', ')}</p>}
        </Card>
        <Card title="Sécurité">
          <Details items={[['Dernière connexion', formatDateTime(member.lastLoginAt)], ['Double authentification', member.twoFactorEnabled ? 'Activée' : 'Non activée']]} />
          {can(actor, 'staff.manage') && member.status === 'invited' && <ActionButton action={resendInvitationAction} fields={{ id }}>Renvoyer l’invitation</ActionButton>}
          {can(actor, 'staff.manage') && member.twoFactorEnabled && (
            <ActionButton action={resetTwoFactorAction} fields={{ id }} confirm="Retirer la double authentification de cette personne ? Elle devra la reconfigurer.">Téléphone perdu : réinitialiser</ActionButton>
          )}
        </Card>
      </div>
    </>
  );
}
