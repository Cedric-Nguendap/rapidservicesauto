import { requireStaff } from '@/modules/identity/session';
import { PageHeader } from '@/ui/display';

export default async function DashboardPage() {
  const actor = await requireStaff();
  return <PageHeader title="Tableau de bord" subtitle={`Bonjour ${actor.name}`} />;
}
