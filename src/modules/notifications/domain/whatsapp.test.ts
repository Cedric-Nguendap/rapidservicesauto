import { describe, expect, it } from 'vitest';
import { bodyProblem, cleanValue, defaultTemplates, exampleOf, toNamed, toNumbered, urlSuffix, variablesOf } from './whatsapp';

describe('modèles WhatsApp', () => {
  const templates = defaultTemplates('https://exemple.test');

  it('les textes proposés respectent les règles de Meta', () => {
    for (const t of templates) {
      expect(bodyProblem(toNamed(t.body, t.variables), variablesOf(t.event)), t.name).toBeNull();
      expect(t.name).toMatch(/^[a-z0-9_]+$/);
      expect(t.variables.map(exampleOf), t.name).not.toContain('exemple');
      for (const b of t.buttons) {
        expect(b.text.length, t.name).toBeLessThanOrEqual(25);
        expect(variablesOf(t.event), t.name).toContain('url');
      }
    }
    expect(new Set(templates.map((t) => t.name)).size).toBe(templates.length);
  });

  it('prévoit un modèle avec document pour le reçu, le devis et la facture', () => {
    expect(templates.filter((t) => t.withFile).map((t) => t.name)).toEqual(['rsa_payment_succeeded_pdf', 'rsa_quote_sent_pdf', 'rsa_invoice_issued_pdf']);
  });

  it('numérote les variables et sait revenir aux noms', () => {
    const numbered = toNumbered('Bonjour {{name}}, commande {{ number }} prête.');
    expect(numbered).toEqual({ body: 'Bonjour {{1}}, commande {{2}} prête.', variables: ['name', 'number'] });
    expect(toNamed(numbered.body, numbered.variables)).toBe('Bonjour {{name}}, commande {{number}} prête.');
  });

  it('signale avant l’envoi ce que Meta refuserait', () => {
    const allowed = ['name', 'number'];
    expect(bodyProblem('{{name}}, bonjour.', allowed)).toMatch(/commence/);
    expect(bodyProblem('Bonjour {{name}}.', allowed)).toMatch(/termine/);
    expect(bodyProblem('Bonjour {{name}} {{number}} prêt', allowed)).toMatch(/séparées/);
    expect(bodyProblem('Bonjour {{autre}} ici', allowed)).toMatch(/inconnue/);
    expect(bodyProblem('De {{name}} à {{name}} ici', allowed)).toMatch(/une fois/);
  });

  it('nettoie les valeurs et n’ouvre que le site approuvé', () => {
    expect(cleanValue('a\n\n b')).toBe('a b');
    expect(cleanValue('')).toBe('—');
    expect(cleanValue('{{{receiverEmail}}')).not.toContain('{{');
    expect(urlSuffix('https://exemple.test/{{1}}', 'https://exemple.test/commande/1?t=a')).toBe('commande/1?t=a');
    expect(urlSuffix('https://exemple.test/{{1}}', 'https://autre.test/x')).toBeNull();
  });
});
