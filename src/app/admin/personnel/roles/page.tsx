import type { Metadata } from 'next';
import { listRoles } from '@/modules/identity';
import { requireStaff } from '@/modules/identity/session';
import { can, PERMISSIONS, SUPER_ADMIN } from '@/platform/rbac';
import { Card, PageHeader, TabLinks } from '@/ui/display';
import { ActionForm, CheckboxField, SubmitButton } from '@/ui/form';
import { updateRoleAction } from '../actions';
import { STAFF_TABS } from '../tabs';

export const metadata: Metadata = { title: 'Rôles et droits' };

export default async function RolesPage() {
  const actor = await requireStaff('staff.read');
  const roles = await listRoles(actor);
  const editable = can(actor, 'staff.manage');
  return (
    <>
      <PageHeader title="Personnel et rôles" />
      <TabLinks items={STAFF_TABS} current="/admin/personnel/roles" />
      {roles.map((role) => {
        const locked = role.code === SUPER_ADMIN || !editable;
        return (
          <Card key={role.id}>
            <details>
              <summary className="flex min-h-11 cursor-pointer flex-wrap items-center gap-x-3">
                <span className="font-display text-xl font-bold">{role.name}</span>
                <span className="text-sm text-steel-500">{role.description} · {role.code === SUPER_ADMIN ? 'tous les droits' : `${role.permissions.length} droit(s)`}</span>
              </summary>
              <ActionForm action={updateRoleAction} success="toast" className="mt-4">
                <input type="hidden" name="id" value={role.id} />
                <div className="grid gap-x-6 sm:grid-cols-2 xl:grid-cols-3">
                  {Object.entries(PERMISSIONS).map(([code, label]) => (
                    <CheckboxField key={code} name="permissions[]" value={code} label={<span className="text-sm">{label}</span>} disabled={locked}
                      defaultChecked={role.code === SUPER_ADMIN || role.permissions.includes(code)} />
                  ))}
                </div>
                {!locked && <SubmitButton size="sm" className="self-start">Enregistrer les droits</SubmitButton>}
              </ActionForm>
            </details>
          </Card>
        );
      })}
    </>
  );
}
