'use server';

import type { ActionState } from '@/platform/http/action';
import { formToObject } from '@/platform/http/action';
import { saveSettings } from '@/platform/settings/admin';
import { isSettingKey, settingsRegistry } from '@/platform/settings/registry';
import { staffAction } from '../action';

export async function saveSettingsAction(_: ActionState, form: FormData) {
  return staffAction(async (actor) => {
    const raw = formToObject(form);
    const values: Record<string, unknown> = {};
    for (const key of (raw.keys as string[] | undefined) ?? []) {
      if (!isSettingKey(key)) continue;
      const value = raw[key];
      switch (settingsRegistry[key].input) {
        case 'switch': values[key] = value === 'on'; break;
        case 'number': values[key] = value === undefined ? undefined : Number(value); break;
        case 'payment-methods':
          values[key] = { mobileMoneyOnline: raw.mobileMoneyOnline === 'on', cashAtCounter: raw.cashAtCounter === 'on', cashOnDelivery: raw.cashOnDelivery === 'on' };
          break;
        default: values[key] = value;
      }
    }
    await saveSettings(actor, values);
    return 'Paramètres enregistrés.';
  });
}
