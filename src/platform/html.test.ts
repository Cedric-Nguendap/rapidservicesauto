import { describe, expect, it } from 'vitest';
import { cleanHtml, htmlToText } from './html';

describe('assainissement du contenu riche', () => {
  it('retire scripts, gestionnaires et liens javascript', () => {
    const html = cleanHtml('<p onclick="x()">Bonjour<script>alert(1)</script> <a href="javascript:alert(1)">lien</a></p>');
    expect(html).not.toMatch(/script|onclick|javascript/);
    expect(html).toContain('Bonjour');
  });
  it('met en forme un texte simple sans interpréter de HTML', () => {
    expect(cleanHtml('## Titre\n\n- a\n- b\n\n1 < 2')).toBe('<h2>Titre</h2><ul><li>a</li><li>b</li></ul><p>1 &lt; 2</p>');
    expect(htmlToText('<p>Un</p><p>Deux</p>')).toBe('Un Deux');
  });
});
