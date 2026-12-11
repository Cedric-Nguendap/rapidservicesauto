'use client';

import { useState } from 'react';
import { ActionForm, SubmitButton, TextField } from '@/ui/form';
import { secondFactorAction, startTwoFactorAction } from '../actions';

interface SetupData {
  qr: string;
  secret: string;
  backupCodes: string[];
}

export function TwoFactorSetup({ next }: { next: string }) {
  const [setup, setSetup] = useState<SetupData | null>(null);
  if (!setup) {
    return (
      <ActionForm action={startTwoFactorAction} success="none" onSuccess={(state) => setSetup(state.data as unknown as SetupData)}>
        <p className="text-sm text-steel-700">Installez une application d’authentification (Google Authenticator, Microsoft Authenticator, Aegis…), puis confirmez votre mot de passe.</p>
        <TextField label="Mot de passe" name="password" type="password" autoComplete="current-password" required />
        <SubmitButton size="lg">Commencer</SubmitButton>
      </ActionForm>
    );
  }
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3 rounded-md border border-steel-200 p-4">
        <p className="text-sm font-semibold">1. Scannez ce code avec l’application</p>
        {/* eslint-disable-next-line @next/next/no-img-element -- image générée en data URI */}
        <img src={setup.qr} alt="QR code d’activation" width={220} height={220} className="self-center" />
        <p className="text-sm text-steel-700">Ou saisissez la clé : <code className="font-mono break-all">{setup.secret}</code></p>
      </div>
      <div className="flex flex-col gap-3 rounded-md border border-yellow-200 bg-yellow-50 p-4">
        <p className="text-sm font-semibold">2. Conservez ces codes de secours (affichés une seule fois)</p>
        <ul className="grid grid-cols-2 gap-1 font-mono text-sm">{setup.backupCodes.map((code) => <li key={code}>{code}</li>)}</ul>
      </div>
      <ActionForm action={secondFactorAction}>
        <input type="hidden" name="suite" value={next} />
        <TextField label="3. Code affiché par l’application" name="code" inputMode="numeric" autoComplete="one-time-code" required />
        <SubmitButton size="lg">Activer</SubmitButton>
      </ActionForm>
    </div>
  );
}
