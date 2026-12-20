import 'server-only';
import { AppError } from '@/platform/errors';
import { uuidv7 } from '@/platform/ids';
import { getIntegration, type IntegrationCode } from '@/platform/integrations';
import { getEmailProvider, SmtpProvider } from '@/integrations/email';
import { getPaymentGateway } from '@/integrations/pawapay';
import { getSmsProvider } from '@/integrations/sms';
import { getWhatsAppProvider } from '@/integrations/whatsapp';
import { getStorage } from '@/integrations/storage';

/** 1 × 1 pixel WebP : fichier de contrôle du stockage. */
const PIXEL = Buffer.from('UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAwA0JaQAA3AA/vuUAAA=', 'base64');

/**
 * Essai réel d'un service avec la configuration ENREGISTRÉE : écriture et suppression d'un fichier,
 * e-mail ou SMS de test, lecture du compte WhatsApp et des opérateurs Mobile Money. Renvoie un message à afficher.
 */
export async function checkIntegration(code: IntegrationCode, input: { to?: string | null } = {}): Promise<string> {
  const config = await getIntegration(code);
  if (config.driver === 'off') throw new AppError('PRECONDITION_FAILED', 'Service désactivé ou incomplet : enregistrez d’abord sa configuration.');
  const simulated = config.driver === 'simulation' ? ' (simulation : rien n’est réellement envoyé hors production)' : '';
  try {
    switch (code) {
      case 'storage': {
        const storage = await getStorage();
        const key = `controle/${uuidv7()}.webp`;
        for (const visibility of ['public', 'private'] as const) {
          await storage.put(visibility, key, PIXEL, 'image/webp');
          await storage.remove(visibility, key);
        }
        return storage.code === 'gcs' ? 'Google Cloud Storage répond : écriture et suppression réussies dans les deux compartiments.' : 'Dossier du serveur accessible en écriture.';
      }
      case 'email': {
        if (!input.to) throw new AppError('VALIDATION_FAILED', 'Indiquez l’adresse qui recevra l’e-mail de test.', { fieldErrors: { to: 'Adresse obligatoire' } });
        const provider = await getEmailProvider();
        if (provider instanceof SmtpProvider) await provider.verify();
        await provider.send({
          to: input.to, subject: 'Test de configuration – Rapide Services Auto',
          text: 'Cet e-mail confirme que l’envoi des e-mails fonctionne.', html: '<p>Cet e-mail confirme que l’envoi des e-mails fonctionne.</p>',
        });
        return `E-mail de test envoyé à ${input.to}${simulated}.`;
      }
      case 'sms': {
        const to = input.to?.replace(/[\s.-]/g, '');
        if (!to || !/^\+\d{8,15}$/.test(to)) throw new AppError('VALIDATION_FAILED', 'Numéro au format international, ex. +241XXXXXXXX.', { fieldErrors: { to: 'Numéro invalide' } });
        await (await getSmsProvider()).send({ to, body: 'Rapide Services Auto : test de configuration des SMS réussi.' });
        return `SMS de test envoyé au ${to}${simulated}.`;
      }
      case 'whatsapp': {
        // Lecture du compte seulement : aucun message n'est envoyé, donc rien n'est facturé.
        const account = await (await getWhatsAppProvider())!.account();
        if (account.status !== 'connected') throw new AppError('PRECONDITION_FAILED', 'Clé valide, mais aucun numéro WhatsApp n’est connecté : connectez-le dans NufiSend.');
        return `Connexion réussie${account.phone ? ` : ${[account.name, account.phone].filter(Boolean).join(', ')}` : ''}${simulated}. Synchronisez les modèles dans Notifications › WhatsApp.`;
      }
      case 'payment': {
        const gateway = await getPaymentGateway();
        if (!gateway) throw new AppError('PRECONDITION_FAILED', 'Paiement en ligne désactivé.');
        const operators = await gateway.operators('GAB', 'XAF');
        if (!operators.length) return `Connexion réussie, mais aucun opérateur n’est activé pour le Gabon sur ce compte${simulated}.`;
        return `Connexion réussie. Opérateurs : ${operators.map((o) => `${o.name} (${o.status === 'OPERATIONAL' ? 'disponible' : o.status === 'DELAYED' ? 'ralenti' : 'fermé'})`).join(', ')}${simulated}.`;
      }
    }
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError('PRECONDITION_FAILED', `Échec du test : ${(error as Error).message.slice(0, 300)}`);
  }
}
