import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { notifications } from '@/modules/notifications/infra/schema';
import { getDb } from '@/platform/db/client';
import { systemActor, toAuditActor } from '@/platform/rbac';
import { updateSetting } from '@/platform/settings';
import { addRequestNote, getRequest, listRequests, replyToRequest, submitRequest, updateRequest } from './index';

const root = systemActor('test');
const input = { type: 'part_search' as const, name: 'Client test', phone: '+24177000001', email: null, customerId: null, subject: null, message: 'Je cherche un alternateur', vehicle: 'Toyota Hilux 2018', reference: '27060-0L020', productId: null };

describe('demandes clients', () => {
  it('enregistre une demande avec photo, accuse réception et alerte l’équipe', async () => {
    await updateSetting('contact.email', 'equipe@garage.test', toAuditActor(root));
    const png = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#0646B8' } }).png().toBuffer();
    const number = await submitRequest(input, [new File([new Uint8Array(png)], 'piece.png', { type: 'image/png' })]);
    expect(number).toMatch(/^DEM-\d{4}-\d{6}$/);
    const { rows } = await listRequests(root, { status: 'open', q: number });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.photos).toBe(1);
    const sent = await getDb().select({ event: notifications.eventCode, recipient: notifications.recipient }).from(notifications);
    expect(sent).toEqual(expect.arrayContaining([
      { event: 'request.received', recipient: '+24177000001' }, { event: 'request.staff_alert', recipient: 'equipe@garage.test' },
    ]));
  });

  it('exige un moyen de recontacter le client', async () => {
    await expect(submitRequest({ ...input, phone: null })).rejects.toThrow(/téléphone ou un e-mail/);
  });

  it('suit le traitement : note, réponse au client, clôture', async () => {
    const number = await submitRequest({ ...input, type: 'contact', message: 'Horaires du samedi ?' });
    const id = (await listRequests(root, { q: number })).rows[0]!.id;
    await addRequestNote(root, id, 'À vérifier avec l’atelier');
    expect((await getRequest(root, id))!.status).toBe('in_progress');
    await replyToRequest(root, id, 'Nous sommes ouverts le samedi matin.');
    await updateRequest(root, id, { status: 'closed', assignedTo: null });
    const request = await getRequest(root, id);
    expect(request!.status).toBe('closed');
    expect(request!.events.map((e) => e.kind)).toEqual(['status', 'reply', 'note']);
    const replies = await getDb().select().from(notifications).where(eq(notifications.eventCode, 'request.answered'));
    expect(replies.some((n) => n.recipient === '+24177000001')).toBe(true);
  });
});
