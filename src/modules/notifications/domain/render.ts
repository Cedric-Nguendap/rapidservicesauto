const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Remplace {{variable}} ; une variable inconnue devient une chaîne vide. */
export function renderTemplate(template: string, data: Record<string, string>): string {
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, key: string) => data[key] ?? '');
}

/** Habillage HTML des e-mails : marine, filet orange, styles en ligne pour les messageries. */
export function emailHtml(title: string, body: string): string {
  const paragraphs = escapeHtml(body)
    .split(/\n{2,}/)
    .map((p) => {
      const url = /^https?:\/\/\S+$/.exec(p.trim());
      if (url) {
        return `<p style="margin:24px 0"><a href="${url[0]}" style="display:inline-block;background:#F47721;color:#04183F;font-weight:700;text-decoration:none;padding:14px 24px;border-radius:4px">Ouvrir</a></p>`;
      }
      const linked = p.replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}" style="color:#0646B8">${u}</a>`);
      return `<p style="margin:0 0 16px;line-height:1.6">${linked.replace(/\n/g, '<br>')}</p>`;
    })
    .join('');
  return `<!doctype html><html lang="fr"><body style="margin:0;background:#EEF1F5;font-family:Arial,sans-serif;color:#0E1726"><div style="max-width:560px;margin:0 auto;padding:24px 12px"><div style="background:#04183F;border-bottom:4px solid #F47721;padding:20px 24px;color:#fff;font-weight:700;font-size:18px">RAPIDE SERVICES AUTO</div><div style="background:#fff;padding:28px 24px"><h1 style="font-size:20px;margin:0 0 20px;color:#04183F">${escapeHtml(title)}</h1>${paragraphs}</div><p style="font-size:12px;color:#5F6B7E;text-align:center">Votre véhicule, notre priorité !</p></div></body></html>`;
}
