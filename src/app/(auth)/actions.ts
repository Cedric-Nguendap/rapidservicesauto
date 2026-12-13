'use server';

import { redirect } from 'next/navigation';
import { z } from 'zod';
import {
  changePassword, confirmPhone, MIN_PASSWORD_LENGTH, requestPasswordReset, resetPasswordWithPhone, resetPasswordWithToken,
  sendEmailVerification, sendPhoneCode, signIn, signOut, startTwoFactorSetup, verifySecondFactor,
} from '@/modules/identity';
import { requireActionUser, safeReturnTo } from '@/modules/identity/session';
import { registerCustomer } from '@/modules/customers';
import { AppError } from '@/platform/errors';
import { parseForm, runAction, type ActionState } from '@/platform/http/action';
import { redirectWithToast } from '@/platform/http/flash';
import { enforceRateLimit } from '@/platform/http/rate-limit';
import { clientIp } from '@/platform/http/request';
import { f } from '@/platform/validation';

const password = () =>
  z.string({ error: 'Champ obligatoire' }).min(MIN_PASSWORD_LENGTH, `${MIN_PASSWORD_LENGTH} caractères minimum`).max(128);
const suite = z.string().optional();
const withReturn = (path: string, returnTo?: string) => (returnTo ? `${path}?suite=${encodeURIComponent(returnTo)}` : path);

export async function signInAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const input = parseForm(z.object({ identifier: f.text(), password: z.string({ error: 'Champ obligatoire' }), suite }), form);
    const result = await signIn(input.identifier, input.password);
    if (result.twoFactor) redirect(withReturn('/connexion/verification', input.suite));
    await redirectWithToast(safeReturnTo(input.suite, result.isStaff ? '/admin' : '/compte'), 'Connexion réussie. Bienvenue !');
  });
}

export async function secondFactorAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const input = parseForm(z.object({ code: f.text(20), suite }), form);
    await verifySecondFactor(input.code);
    await redirectWithToast(safeReturnTo(input.suite, '/admin'), 'Connexion réussie. Bienvenue !');
  });
}

export async function registerAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const input = parseForm(
      z.object({
        name: f.text(120), phone: f.phone(), email: f.optEmail(), password: password(), marketing: f.bool(), suite,
        terms: f.bool().refine((v) => v, 'Votre accord est nécessaire pour créer un compte'),
      }),
      form,
    );
    await enforceRateLimit(`register:${await clientIp()}`, 10, 3600);
    await registerCustomer(input);
    await signIn(input.phone, input.password);
    await redirectWithToast(withReturn('/verification', input.suite), 'Compte créé. Confirmez votre numéro avec le code reçu par SMS.');
  });
}

export async function signOutAction(): Promise<void> {
  await signOut();
  await redirectWithToast('/', 'Vous êtes déconnecté. À bientôt !');
}

export async function forgotPasswordAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const { identifier } = parseForm(z.object({ identifier: f.text() }), form);
    const { phone } = await requestPasswordReset(identifier);
    if (phone) redirect(`/reinitialiser?tel=${encodeURIComponent(phone)}`);
    return 'Si un compte existe avec cette adresse, un lien de réinitialisation vient d’être envoyé. Pensez à vérifier les courriers indésirables.';
  });
}

export async function resetPasswordAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const input = parseForm(
      z.object({ token: z.string().optional(), phone: f.optPhone(), code: z.string().optional(), password: password() }),
      form,
    );
    if (input.token) await resetPasswordWithToken(input.token, input.password);
    else if (input.phone && input.code) await resetPasswordWithPhone(input.phone, input.code, input.password);
    else throw new AppError('VALIDATION_FAILED', 'Saisissez le code reçu par SMS.', { fieldErrors: { code: 'Code obligatoire' } });
    redirect('/connexion?mot-de-passe=modifie');
  });
}

export async function verifyPhoneAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const user = await requireActionUser();
    const input = parseForm(z.object({ code: f.text(10), suite }), form);
    await confirmPhone(user.id, input.code);
    await redirectWithToast(safeReturnTo(input.suite, '/compte'), 'Numéro confirmé.');
  });
}

export async function resendPhoneCodeAction(): Promise<ActionState> {
  return runAction(async () => {
    const user = await requireActionUser();
    if (!user.phone || user.phoneVerified) return 'Votre numéro est déjà vérifié.';
    await sendPhoneCode('verify', user.phone);
    return 'Nouveau code envoyé.';
  });
}

export async function resendEmailAction(): Promise<ActionState> {
  return runAction(async () => {
    const user = await requireActionUser();
    await sendEmailVerification(user.id);
    return 'E-mail de confirmation envoyé.';
  });
}

export async function changePasswordAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    const user = await requireActionUser();
    const input = parseForm(z.object({ currentPassword: z.string({ error: 'Champ obligatoire' }), newPassword: password() }), form);
    await changePassword(user.id, input.currentPassword, input.newPassword);
    return 'Mot de passe modifié. Vos autres appareils ont été déconnectés.';
  });
}

export async function startTwoFactorAction(_: ActionState, form: FormData): Promise<ActionState> {
  return runAction(async () => {
    await requireActionUser();
    const input = parseForm(z.object({ password: z.string({ error: 'Champ obligatoire' }) }), form);
    const { uri, backupCodes } = await startTwoFactorSetup(input.password);
    const { toDataURL } = await import('qrcode');
    const secret = new URL(uri).searchParams.get('secret') ?? '';
    return { data: { qr: await toDataURL(uri, { margin: 1, width: 220, color: { dark: '#04183F' } }), secret, backupCodes } };
  });
}
