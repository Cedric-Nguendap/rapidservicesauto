import 'server-only';
import sanitizeHtml from 'sanitize-html';

/** Assainit un contenu riche saisi dans le back-office. Un texte simple est converti en paragraphes. */
export function cleanHtml(input: string | null | undefined): string | null {
  const value = input?.trim();
  if (!value) return null;
  const html = /<\w+[\s>]/.test(value) ? value : textToHtml(value);
  return sanitizeHtml(html, {
    allowedTags: ['p', 'br', 'strong', 'b', 'em', 'i', 'u', 'ul', 'ol', 'li', 'h2', 'h3', 'h4', 'a', 'blockquote', 'table', 'thead', 'tbody', 'tr', 'th', 'td'],
    allowedAttributes: { a: ['href', 'target', 'rel'] },
    allowedSchemes: ['https', 'http', 'mailto', 'tel'],
    transformTags: { a: sanitizeHtml.simpleTransform('a', { rel: 'noopener noreferrer' }) },
  });
}

const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Mise en forme légère : paragraphes, listes « - », titres « ## ». */
function textToHtml(text: string): string {
  return text.replace(/\r/g, '').split(/\n{2,}/).map((block) => {
    const lines = block.split('\n').map((line) => escape(line.trim())).filter(Boolean);
    if (!lines.length) return '';
    if (lines.every((line) => line.startsWith('- '))) return `<ul>${lines.map((line) => `<li>${line.slice(2)}</li>`).join('')}</ul>`;
    const title = /^## (.+)$/.exec(lines[0]!);
    if (title) return `<h2>${title[1]}</h2>${lines.length > 1 ? `<p>${lines.slice(1).join('<br>')}</p>` : ''}`;
    return `<p>${lines.join('<br>')}</p>`;
  }).join('');
}

export const htmlToText = (html: string | null | undefined) =>
  sanitizeHtml((html ?? '').replace(/<\/(p|li|h\d)>/g, ' '), { allowedTags: [], allowedAttributes: {} }).replace(/\s+/g, ' ').trim();
