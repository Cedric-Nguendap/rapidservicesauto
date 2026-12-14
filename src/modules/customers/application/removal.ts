import 'server-only';
import { eq, sql } from 'drizzle-orm';
import { anonymizeUser } from '@/modules/identity';
import { recordAudit } from '@/platform/audit';
import { getDb } from '@/platform/db/client';
import { deleteOrArchive, type RemovalOutcome } from '@/platform/db/removal';
import { AppError } from '@/platform/errors';
import { requirePermission, toAuditActor, type Actor } from '@/platform/rbac';
import { addresses, consentRecords, customers, customerVehicles } from '../infra/schema';

/**
 * Supprime un client.
 * - Sans historique (aucune commande, devis, rendez-vous, intervention, facture…) : effacé avec ses adresses,
 *   véhicules et consentements.
 * - Avec historique : **anonymisé**. Nom, coordonnées, notes, adresses et plaques sont effacés, le compte en
 *   ligne est fermé ; les documents commerciaux restent (obligation comptable), sans lien vers une personne.
 * Dans les deux cas, son éventuel compte en ligne est fermé.
 */
export async function deleteCustomer(actor: Actor, id: string): Promise<{ outcome: RemovalOutcome; message: string }> {
  requirePermission(actor, 'customers.manage');
  return getDb().transaction(async (tx) => {
    const [customer] = await tx.select().from(customers).where(eq(customers.id, id)).for('update');
    if (!customer) throw new AppError('NOT_FOUND', 'Client introuvable.');
    if (customer.anonymizedAt) throw new AppError('CONFLICT', 'Ce client a déjà été supprimé (anonymisé).');
    if (customer.userId) await anonymizeUser(tx, customer.userId);

    const outcome = await deleteOrArchive(tx, async (sp) => {
      // Paniers et favoris : sans valeur d'historique.
      await sp.execute(sql`delete from cart_items where cart_id in (select id from carts where customer_id = ${id})`);
      await sp.execute(sql`delete from carts where customer_id = ${id}`);
      await sp.execute(sql`delete from favorites where customer_id = ${id}`);
      await sp.delete(consentRecords).where(eq(consentRecords.customerId, id));
      await sp.delete(addresses).where(eq(addresses.customerId, id));
      await sp.delete(customerVehicles).where(eq(customerVehicles.customerId, id));
      await sp.delete(customers).where(eq(customers.id, id));
    }, async () => {
      const now = new Date();
      await tx.update(customers).set({
        name: 'Client supprimé', companyName: null, taxId: null, tradeRegister: null, email: null, phone: null, internalNotes: null,
        anonymizedAt: now, archivedAt: now,
      }).where(eq(customers.id, id));
      await tx.update(addresses).set({
        label: null, recipientName: 'Client supprimé', phone: '', district: null, landmark: null, street: null, additionalInfo: null, isDefault: false, archivedAt: now,
      }).where(eq(addresses.customerId, id));
      await tx.update(customerVehicles).set({ registrationPlate: null, vin: null, nickname: null, archivedAt: now }).where(eq(customerVehicles.customerId, id));
    });
    await recordAudit(tx, {
      actor: toAuditActor(actor), action: outcome === 'deleted' ? 'customer.deleted' : 'customer.anonymized', entityType: 'customer', entityId: id,
      // Aucune donnée personnelle dans le journal : seulement le fait.
      after: { outcome, hadAccount: !!customer.userId },
    });
    return {
      outcome,
      message: outcome === 'deleted'
        ? 'Client supprimé.'
        : 'Client anonymisé : ses coordonnées sont effacées ; ses commandes, devis et factures restent dans l’historique sans donnée personnelle.',
    };
  });
}
