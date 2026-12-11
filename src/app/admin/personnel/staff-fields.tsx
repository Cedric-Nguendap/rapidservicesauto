import { CheckboxField, TextField } from '@/ui/form';

export function StaffFields({ roles, staff }: {
  roles: { id: string; name: string; description: string | null }[];
  staff?: { name: string; phone: string | null; jobTitle: string | null; roles: { id: string }[] };
}) {
  return (
    <>
      <TextField label="Nom et prénom" name="name" defaultValue={staff?.name} required />
      {!staff && <TextField label="E-mail" name="email" type="email" hint="L’invitation sera envoyée à cette adresse." required />}
      <TextField label="Téléphone" name="phone" type="tel" defaultValue={staff?.phone ?? ''} />
      <TextField label="Fonction" name="jobTitle" defaultValue={staff?.jobTitle ?? ''} />
      <fieldset className="flex flex-col gap-1">
        <legend className="mb-1 text-sm font-semibold">Rôles</legend>
        {roles.map((role) => (
          <CheckboxField key={role.id} name="roleIds[]" value={role.id} defaultChecked={staff?.roles.some((r) => r.id === role.id)}
            label={<><strong>{role.name}</strong> <span className="text-sm text-steel-500">{role.description}</span></>} />
        ))}
      </fieldset>
    </>
  );
}
