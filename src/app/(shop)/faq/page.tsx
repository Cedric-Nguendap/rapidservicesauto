import type { Metadata } from 'next';
import { ChevronDown } from 'lucide-react';
import { listFaq } from '@/modules/content';
import { ButtonLink } from '@/ui/button';
import { Breadcrumbs, EmptyState } from '@/ui/display';

export const metadata: Metadata = { title: 'Questions fréquentes' };

export default async function FaqPage() {
  const items = await listFaq();
  const groups = Map.groupBy(items, (i) => i.topic ?? 'Général');
  const jsonLd = {
    '@context': 'https://schema.org', '@type': 'FAQPage',
    mainEntity: items.map((i) => ({ '@type': 'Question', name: i.question, acceptedAnswer: { '@type': 'Answer', text: i.answer } })),
  };
  return (
    <div className="container-rsa flex max-w-3xl flex-col gap-6 py-8">
      <Breadcrumbs items={[{ label: 'Accueil', href: '/' }, { label: 'Questions fréquentes' }]} />
      <h1 className="font-display text-4xl font-bold text-blue-900 uppercase sm:text-5xl">Questions fréquentes</h1>
      {items.length ? (
        <>
          <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c') }} />
          {[...groups].map(([topic, questions]) => (
            <section key={topic} aria-labelledby={`faq-${topic}`} className="flex flex-col gap-2">
              <h2 id={`faq-${topic}`} className="font-display text-2xl font-bold uppercase">{topic}</h2>
              {questions.map((q) => (
                <details key={q.id} className="group rounded-sm border border-steel-200 bg-white open:border-blue-200">
                  <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 px-4 font-semibold">
                    {q.question}<ChevronDown size={18} className="flex-none transition-transform group-open:rotate-180" aria-hidden="true" />
                  </summary>
                  <div className="prose-rsa border-t border-steel-100 px-4 pb-4" dangerouslySetInnerHTML={{ __html: q.answer }} />
                </details>
              ))}
            </section>
          ))}
        </>
      ) : (
        <EmptyState title="Aucune question publiée pour le moment">Posez-nous directement votre question.</EmptyState>
      )}
      <div className="flex flex-col gap-3 rounded-sm bg-steel-50 p-5 sm:flex-row sm:items-center sm:justify-between">
        <p><strong>Vous n’avez pas trouvé votre réponse&nbsp;?</strong> Écrivez-nous, nous vous répondons rapidement.</p>
        <ButtonLink href="/contact" variant="secondary" size="sm" className="flex-none">Nous contacter</ButtonLink>
      </div>
    </div>
  );
}
