import { describe, expect, it } from 'vitest';
import { EVENTS, type EventDefinition } from './events';
import { emailHtml, renderTemplate } from './render';

describe('modèles de notification', () => {
  it('remplace les variables et ignore les inconnues', () => {
    expect(renderTemplate('Bonjour {{name}} {{x}}!', { name: 'Awa' })).toBe('Bonjour Awa !');
  });
  it('échappe le contenu fourni par un utilisateur', () => {
    expect(emailHtml('Titre', '<script>alert(1)</script>')).not.toContain('<script>');
  });
  it('n’utilise que des variables déclarées', () => {
    for (const [code, event] of Object.entries(EVENTS) as [string, EventDefinition][]) {
      const text = `${event.email?.subject ?? ''}${event.email?.body ?? ''}${event.sms ?? ''}`;
      for (const [, name] of text.matchAll(/\{\{(\w+)\}\}/g)) expect(event.variables, code).toContain(name);
    }
  });
});
