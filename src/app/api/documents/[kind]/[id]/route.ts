import { documentOwner, renderDocument, type DocumentKind } from '@/modules/billing';
import { getOrCreateCustomerForUser } from '@/modules/customers';
import { getActor, getSessionUser } from '@/modules/identity/session';
import { canAccessOrderDocuments } from '@/modules/sales';
import { can, type Permission } from '@/platform/rbac';

const KINDS: Record<string, { kind: DocumentKind; staff: Permission[] }> = {
  recu: { kind: 'receipt', staff: ['payments.read', 'orders.read'] },
  facture: { kind: 'invoice', staff: ['invoices.read'] },
  avoir: { kind: 'credit_note', staff: ['invoices.read'] },
};
const UUID = /^[0-9a-f-]{36}$/i;
const notFound = () => new Response('Document introuvable.', { status: 404, headers: { 'Cache-Control': 'no-store' } });

/**
 * PDF des reçus, factures et avoirs, générés à la demande.
 * Accès : personnel autorisé, client propriétaire de la commande, ou lien signé de la commande (`?t=`).
 * Toute autre demande reçoit 404, sans révéler si le document existe.
 */
export async function GET(request: Request, { params }: { params: Promise<{ kind: string; id: string }> }) {
  const { kind: slug, id } = await params;
  const config = KINDS[slug];
  if (!config || !UUID.test(id)) return notFound();
  const owner = await documentOwner(config.kind, id);
  if (!owner) return notFound();

  const actor = await getActor();
  let allowed = actor.isStaff && can(actor, ...config.staff);
  if (!allowed && owner.orderId) {
    const user = await getSessionUser();
    const customerId = user && !user.isStaff ? (await getOrCreateCustomerForUser(user)).id : null;
    allowed = await canAccessOrderDocuments(owner.orderId, { customerId, token: new URL(request.url).searchParams.get('t') });
  }
  if (!allowed) return notFound();

  const doc = await renderDocument(config.kind, id);
  if (!doc) return notFound();
  return new Response(new Uint8Array(doc.pdf), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${doc.filename}"`,
      'Cache-Control': 'private, no-store',
      'X-Robots-Tag': 'noindex',
    },
  });
}
