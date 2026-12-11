import { describe, expect, it } from 'vitest';
import { systemActor, type Actor } from '@/platform/rbac';
import {
  getActiveBanners, getContentForEdit, getPublishedContent, listArticles, listFaq, listFooterPages, restoreContentVersion, saveBanner, saveContent, saveFaq,
} from './index';

const root = systemActor('test');
const writer: Actor = { type: 'user', userId: null as unknown as string, name: 'Rédacteur', isStaff: true, permissions: new Set(['content.edit']) };
const base = { id: null, kind: 'page' as const, slug: null, excerpt: null, topic: null, seoDescription: null, showInFooter: true };

describe('contenus', () => {
  it('publie une page, garde les versions et restaure une version', async () => {
    const id = await saveContent(root, { ...base, title: 'Livraison et retours', body: '## Délais\n- Libreville : 24 h', status: 'published' });
    expect((await getPublishedContent('page', 'livraison-et-retours'))!.body).toContain('<h2>Délais</h2>');
    expect(await listFooterPages()).toContainEqual({ slug: 'livraison-et-retours', title: 'Livraison et retours' });
    await saveContent(root, { ...base, id, title: 'Livraison et retours', slug: 'livraison-et-retours', body: 'Texte modifié', status: 'published' });
    const edit = await getContentForEdit(root, id);
    expect(edit!.versions).toHaveLength(2);
    await restoreContentVersion(root, edit!.versions[1]!.id);
    expect((await getPublishedContent('page', 'livraison-et-retours'))!.body).toContain('Délais');
  });

  it('réserve la publication au droit content.manage et protège les adresses du site', async () => {
    await expect(saveContent(writer, { ...base, title: 'Brouillon', body: 'x', status: 'published' })).rejects.toThrow();
    const draft = await saveContent(writer, { ...base, title: 'Note interne', body: '<p>Texte</p><script>alert(1)</script>', status: 'draft' });
    expect((await getContentForEdit(root, draft))!.body).not.toContain('script');
    expect(await getPublishedContent('page', 'note-interne')).toBeNull();
    await expect(saveContent(root, { ...base, title: 'Panier', body: 'x', status: 'draft' })).rejects.toThrow(/réservée/);
  });

  it('liste les articles publiés par thème, la FAQ publiée et les bannières en cours', async () => {
    await saveContent(root, { ...base, kind: 'article', title: 'Changer ses plaquettes', topic: 'Freinage', body: 'Texte', status: 'published', showInFooter: false });
    await saveContent(root, { ...base, kind: 'article', title: 'Brouillon d’article', topic: 'Entretien', body: 'Texte', status: 'draft', showInFooter: false });
    const articles = await listArticles({ topic: 'Freinage' });
    expect(articles.rows.map((a) => a.title)).toEqual(['Changer ses plaquettes']);
    expect(articles.topics).toEqual(['Freinage']);

    await saveFaq(root, { id: null, question: 'Livrez-vous ?', answer: 'Oui.', topic: 'Livraison', position: 0, isPublished: true });
    await saveFaq(root, { id: null, question: 'Question masquée', answer: 'Non.', topic: null, position: 0, isPublished: false });
    expect((await listFaq()).map((q) => q.question)).toEqual(['Livrez-vous ?']);

    const day = 86_400_000;
    await saveBanner(root, { id: null, title: 'Promo en cours', text: null, ctaLabel: 'Voir', href: '/boutique?promo=1', startsAt: new Date(Date.now() - day), endsAt: new Date(Date.now() + day), isActive: true, position: 0 });
    await saveBanner(root, { id: null, title: 'Promo future', text: null, ctaLabel: null, href: null, startsAt: new Date(Date.now() + day), endsAt: null, isActive: true, position: 1 });
    expect((await getActiveBanners()).map((b) => b.title)).toEqual(['Promo en cours']);
    await expect(saveBanner(root, { id: null, title: 'Lien externe', text: null, ctaLabel: null, href: 'https://exemple.com', startsAt: null, endsAt: null, isActive: true, position: 0 })).rejects.toThrow(/adresse du site/);
  });
});
