import type { Metadata } from 'next';
import { listRoles } from '@/modules/identity';
import { requireStaff } from '@/modules/identity/session';
import { Card, PageHeader } from '@/ui/display';
import { ActionForm, SubmitButton } from '@/ui/form';
import { inviteStaffAction } from '../actions';
import { StaffFields } from '../staff-fields';

export const metadata: Metadata = { title: 'Inviter un membre' };

export default async function InviteStaffPage() {
  const actor = await requireStaff('staff.manage');
  return (
    <>
      <PageHeader title="Inviter un membre" />
      <Card className="max-w-2xl">
        <ActionForm action={inviteStaffAction}>
          <StaffFields roles={await listRoles(actor)} />
          <SubmitButton>Envoyer l’invitation</SubmitButton>
        </ActionForm>
      </Card>
    </>
  );
}
