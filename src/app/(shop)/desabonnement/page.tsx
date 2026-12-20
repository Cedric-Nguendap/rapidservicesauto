import type { Metadata } from 'next';
import { isValidUnsubscribe, MARKETING_CHANNELS } from '@/modules/customers';
import { Alert } from '@/ui/display';
import { ActionForm, SubmitButton } from '@/ui/form';
import { unsubscribeAction } from './actions';

export const metadata: Metadata = { title: 'Désabonnement', robots: { index: false } };

const UUID = /^[0-9a-f-]{36}$/i;
const CHANNEL_LABEL = { email: 'par e-mail', sms: 'par SMS', whatsapp: 'par WhatsApp' } as const;

/**
 * Le lien des messages ouvre cette page ; le désabonnement demande un clic,
 * pour que les antivirus qui visitent les liens ne désabonnent personne.
 */
export default async function UnsubscribePage({ searchParams }: { searchParams: Promise<{ c?: string; canal?: string; t?: string; fait?: string }> }) {
  const { c, canal, t, fait } = await searchParams;
  const channel = MARKETING_CHANNELS.find((known) => known === canal) ?? null;
  const done = MARKETING_CHANNELS.find((known) => known === fait) ?? null;
  const valid = !!c && UUID.test(c) && !!channel && isValidUnsubscribe(c, channel, t);
  return (
    <div className="container-rsa flex max-w-xl flex-col gap-5 py-12">
      <h1 className="font-display text-4xl font-bold text-blue-900 uppercase">Désabonnement</h1>
      {done ? (
        <Alert tone="success" title="C’est fait">
          Vous ne recevrez plus nos offres ni nos rappels {CHANNEL_LABEL[done]}. Les messages liés à vos commandes et rendez-vous continuent d’arriver. Vous pouvez changer d’avis depuis votre compte, rubrique « Communications ».
        </Alert>
      ) : valid ? (
        <>
          <p className="text-steel-700">Ne plus recevoir nos offres et rappels d’entretien {CHANNEL_LABEL[channel]} ?</p>
          <ActionForm action={unsubscribeAction}>
            <input type="hidden" name="c" value={c} />
            <input type="hidden" name="canal" value={channel} />
            <input type="hidden" name="t" value={t} />
            <SubmitButton size="lg" className="self-start">Me désabonner</SubmitButton>
          </ActionForm>
        </>
      ) : (
        <Alert tone="warning" title="Lien incomplet ou expiré">
          Ouvrez le lien complet reçu dans le message, ou gérez vos préférences depuis votre compte, rubrique « Communications ».
        </Alert>
      )}
    </div>
  );
}
