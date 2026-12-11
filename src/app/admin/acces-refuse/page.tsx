import { EmptyState } from '@/ui/display';
import { Lock } from 'lucide-react';

export default function ForbiddenPage() {
  return <EmptyState icon={Lock} title="Accès non autorisé">Votre rôle ne donne pas accès à cette page. Demandez à un administrateur si vous en avez besoin.</EmptyState>;
}
