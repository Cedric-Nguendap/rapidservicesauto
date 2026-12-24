import type { Metadata } from 'next';
import Link from 'next/link';
import type { Route } from 'next';
import { notFound } from 'next/navigation';
import { BadgeCheck, ChevronRight, CircleAlert, CircleX, MessageCircle, ShieldCheck, Store, Truck } from 'lucide-react';
import { listFooterPages } from '@/modules/content';
import { favoriteSet, listProductReviews, myReviewState } from '@/modules/engagement';
import { getProductPage } from '@/modules/storefront';
import { getEnv } from '@/platform/config/env';
import { cleanHtml } from '@/platform/html';
import { ButtonLink } from '@/ui/button';
import { Alert, Breadcrumbs, Details, fcfa, formatDate, Pill, Price, Tag } from '@/ui/display';
import { formatRating, Stars } from '@/ui/stars';
import { getCartOwner, getShopInfo, getVehicle, whatsappHref } from '../../context';
import { BackInStockForm, BuyBox, FavoriteButton } from '../../_components/cart-buttons';
import { AXLE_LABELS, CONDITION_LABELS } from '../../_components/labels';
import { first, type SearchParams } from '../../_components/listing-params';
import { MiniProductCard } from '../../_components/product-card';
import { Gallery, ProductTabs } from '../../_components/product-tabs';
import { ReviewForm } from '../../_components/review-form';
import { StockStatus } from '../../_components/status';
import { formatNumber } from '@/platform/money';

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<SearchParams> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const product = await getProductPage((await params).slug, null);
  if (!product) return {};
  return {
    title: product.name,
    description: product.shortDescription ?? `${product.name} — référence ${product.variants[0]!.sku}. Retrait au garage ou livraison au Gabon.`,
    openGraph: product.images[0] ? { images: [product.images[0].url] } : undefined,
  };
}

export default async function ProductPage({ params, searchParams }: Props) {
  const [{ slug }, sp, vehicle, info, infoPages] = await Promise.all([params, searchParams, getVehicle(), getShopInfo(), listFooterPages()]);
  const returnsPage = infoPages.find((p) => p.slug.includes('retour'));
  const product = await getProductPage(slug, vehicle);
  if (!product) notFound();
  const variant = product.variants.find((v) => v.sku === first(sp.variante)) ?? product.variants[0]!;
  const path = `/produits/${slug}`;
  const { customerId } = await getCartOwner();
  const [favorites, reviewList, myReview] = await Promise.all([
    favoriteSet(customerId, [product.id]), listProductReviews(product.id), myReviewState(customerId, product.id),
  ]);
  const isFavorite = favorites.has(product.id);
  const rating = reviewList?.summary.average != null ? { average: reviewList.summary.average, count: reviewList.summary.count } : null;
  const saving = variant.listPrice - variant.finalPrice;
  const promoEnd = saving > 0n && variant.salePrice !== null && variant.finalPrice === variant.salePrice ? variant.saleEndsAt : null;
  const absolute = (url: string) => (url.startsWith('/') ? `${getEnv().APP_URL}${url}` : url);
  const jsonLd = {
    '@context': 'https://schema.org', '@type': 'Product', name: product.name, sku: variant.sku, mpn: product.oem[0],
    brand: product.brand ? { '@type': 'Brand', name: product.brand } : undefined, image: product.images.map((i) => absolute(i.url)),
    description: product.shortDescription ?? undefined,
    itemCondition: `https://schema.org/${{ new: 'NewCondition', used: 'UsedCondition', refurbished: 'RefurbishedCondition' }[product.condition]}`,
    offers: {
      '@type': 'Offer', priceCurrency: 'XAF', price: variant.finalPrice.toString(), url: absolute(path),
      availability: `https://schema.org/${variant.bucket === 'stock' ? 'InStock' : variant.bucket === 'order' ? 'BackOrder' : 'OutOfStock'}`,
    },
    // Uniquement des avis réels, vérifiés et modérés.
    aggregateRating: rating ? { '@type': 'AggregateRating', ratingValue: rating.average, reviewCount: rating.count, bestRating: 5, worstRating: 1 } : undefined,
    review: reviewList?.items.slice(0, 5).map((r) => ({
      '@type': 'Review', author: { '@type': 'Person', name: r.author }, datePublished: r.createdAt.toISOString().slice(0, 10),
      reviewRating: { '@type': 'Rating', ratingValue: r.rating, bestRating: 5 }, name: r.title ?? undefined, reviewBody: r.body,
    })),
  };
  const waText = `Bonjour, pouvez-vous confirmer la compatibilité de « ${product.name} » (réf. ${variant.sku})${vehicle ? ` avec mon ${vehicle.label}` : ''} ?`;

  const compatBox = product.isUniversal ? (
    <Box tone="success" icon={ShieldCheck} title="Pièce universelle">Elle s’adapte à tous les véhicules indiqués dans ses caractéristiques.</Box>
  ) : !vehicle ? (
    <Box tone="info" icon={CircleAlert} title="Vérifiez la compatibilité" action={<Link href={`/vehicule?suite=${encodeURIComponent(path)}` as Route} className="text-sm font-semibold underline">Choisir mon véhicule</Link>}>
      Indiquez votre véhicule pour savoir si cette pièce lui convient.
    </Box>
  ) : product.compat === 'verified' ? (
    <Box tone="success" icon={ShieldCheck} title={<><strong>Compatible</strong> avec votre {vehicle.label}</>} action={<ChangeLink path={path} />}>
      Compatibilité vérifiée par l’équipe RSA.
    </Box>
  ) : product.compat === 'unverified' ? (
    <Box tone="warning" icon={CircleAlert} title={<>Compatibilité <strong>à confirmer</strong> avec votre {vehicle.label}</>} action={<ChangeLink path={path} />}>
      Les données indiquent une compatibilité probable, non encore vérifiée. Demandez-nous confirmation avant de commander.
    </Box>
  ) : (
    <Box tone="danger" icon={CircleX} title={<>Aucune compatibilité connue avec votre {vehicle.label}</>} action={<ChangeLink path={path} />}>
      Consultez l’onglet « Véhicules compatibles » ou demandez-nous conseil.
    </Box>
  );

  const specs: [string, string][] = [
    ...(product.axle ? [['Position', AXLE_LABELS[product.axle]] as [string, string]] : []),
    ['État', CONDITION_LABELS[product.condition]],
    ...product.specs.map((s): [string, string] => [s.label, s.value]),
    ...(variant.weightG ? [['Poids', `${formatNumber(variant.weightG / 1000)} kg`] as [string, string]] : []),
  ];

  return (
    <div className="container-rsa flex flex-col gap-10 py-6 lg:py-8">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c') }} />
      <Breadcrumbs items={[{ label: 'Accueil', href: '/' }, ...product.trail.map((c) => ({ label: c.name, href: `/categories/${c.slug}` })), { label: product.name }]} />

      <div className="grid gap-8 lg:grid-cols-2 lg:gap-12">
        <Gallery images={product.images} name={product.name} badge={variant.discount > 0 ? <Tag kind="promo">−{variant.discount} %</Tag> : undefined} />

        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-2">
            <p className="flex items-center gap-2">
              {product.brand && <span className="text-sm font-bold tracking-wider text-blue-600 uppercase">{product.brand}</span>}
              <Pill tone="info">{CONDITION_LABELS[product.condition]}</Pill>
            </p>
            <h1 className="font-display text-4xl leading-[1.05] font-bold text-blue-900 sm:text-5xl">{product.name}</h1>
            <p className="flex flex-wrap gap-x-5 font-mono text-sm text-steel-700">
              <span><span className="text-steel-500">SKU</span> {variant.sku}</span>
              {product.oem.length > 0 && <span><span className="text-steel-500">OEM</span> {product.oem.join(' · ')}</span>}
            </p>
            {rating && (
              <a href="#avis" className="flex items-center gap-2 self-start text-sm text-steel-700 no-underline hover:underline">
                <Stars value={rating.average} /><strong className="text-steel-900">{formatRating(rating.average)}</strong> · {rating.count} avis
              </a>
            )}
          </div>

          {compatBox}

          {product.variants.length > 1 && (
            <nav aria-label="Versions" className="flex flex-wrap gap-2">
              {product.variants.map((v) => (
                <Link key={v.id} href={`${path}?variante=${encodeURIComponent(v.sku)}` as Route} aria-current={v.id === variant.id ? 'true' : undefined} replace scroll={false}
                  className={`flex min-h-11 items-center rounded-sm border px-4 text-sm font-semibold no-underline ${v.id === variant.id ? 'border-blue-600 bg-blue-50 text-blue-700' : 'border-steel-300 bg-white text-steel-900'}`}>
                  {v.label ?? v.sku}
                </Link>
              ))}
            </nav>
          )}

          <div className="flex flex-col gap-1 border-t border-steel-200 pt-5">
            <div className="flex flex-wrap items-center gap-3">
              <Price amount={variant.finalPrice} was={saving > 0n ? variant.listPrice : null} size="lg" />
              {saving > 0n && <span className="rounded-sm bg-yellow-50 px-2 py-1 text-sm font-semibold text-yellow-800">Vous économisez {fcfa(saving)}</span>}
            </div>
            <p className="text-sm text-steel-500">{product.vatRateBps ? 'Prix TTC' : 'Prix'}{promoEnd && ` · Promotion valable jusqu’au ${formatDate(promoEnd)}`}</p>
          </div>

          <StockStatus bucket={variant.bucket} available={variant.available} lowStock={variant.lowStock} leadTimeDays={variant.leadTimeDays} className="text-base"
            suffix={info.pickup ? '· disponible au retrait après confirmation' : undefined} />

          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              {variant.bucket === 'out'
                ? <div id="alerte" className="rounded-sm border border-steel-200 p-4"><BackInStockForm variantId={variant.id} /></div>
                : <BuyBox key={variant.id} variantId={variant.id} max={variant.available} onOrder={variant.bucket === 'order'} />}
            </div>
            <FavoriteButton productId={product.id} active={isFavorite} returnTo={path} />
          </div>

          {(info.pickup || info.delivery || info.paymentLabels.length > 0) && (
            <div className="rounded-sm border border-steel-200">
              <div className="grid sm:grid-cols-2">
                {info.pickup && <Feature icon={Store} title="Retrait au garage">Code de retrait envoyé par SMS</Feature>}
                {info.delivery && <Feature icon={Truck} title="Livraison">Frais calculés selon votre zone</Feature>}
              </div>
              {info.paymentLabels.length > 0 && (
                <p className="border-t border-steel-200 bg-steel-50 px-4 py-3 text-sm"><strong>Paiement :</strong> {info.paymentLabels.join(' · ')}</p>
              )}
            </div>
          )}

          <Link href={`/contact?produit=${encodeURIComponent(slug)}` as Route} className="text-sm underline">Poser une question sur cette pièce</Link>
          {info.whatsapp && (
            <a href={whatsappHref(info.whatsapp, waText)} target="_blank" rel="noopener noreferrer"
              className="flex items-center gap-3 rounded-sm border border-steel-200 p-4 text-steel-900 no-underline hover:border-success-600">
              <span className="flex size-10 flex-none items-center justify-center rounded-full bg-success-50 text-success-700"><MessageCircle size={20} aria-hidden="true" /></span>
              <span className="flex-1"><strong className="block">Un doute sur la pièce&nbsp;?</strong><span className="text-sm text-steel-700">Demandez confirmation sur WhatsApp, la référence est jointe au message.</span></span>
              <ChevronRight size={18} className="text-steel-500" aria-hidden="true" />
            </a>
          )}
        </div>
      </div>

      <ProductTabs items={[
        {
          id: 'caracteristiques', label: 'Caractéristiques',
          content: (
            <div className="grid gap-8 lg:grid-cols-2">
              <Details items={specs} />
              <div className="chamfer flex flex-col items-start gap-3 bg-blue-900 p-6 text-white">
                <p className="font-mono text-xs tracking-[0.12em] text-yellow-500">POSE À L’ATELIER</p>
                <p className="font-display text-2xl leading-tight font-bold uppercase">Faites monter cette pièce par nos mécaniciens</p>
                <p className="text-blue-100">Prenez rendez-vous : le garage vous confirme le créneau et le devis de pose avant l’intervention.</p>
                <ButtonLink href="/garage/rendez-vous" variant="white" size="sm">Réserver la pose</ButtonLink>
              </div>
            </div>
          ),
        },
        {
          id: 'description', label: 'Description',
          content: product.description
            ? <div className="prose-rsa max-w-3xl" dangerouslySetInnerHTML={{ __html: cleanHtml(product.description) ?? '' }} />
            : <p className="text-steel-700">{product.shortDescription ?? 'Pas de description détaillée pour cette pièce.'}</p>,
        },
        {
          id: 'vehicules', label: `Véhicules compatibles (${product.compatibilities.length})`,
          content: product.isUniversal ? <p>Pièce universelle.</p> : product.compatibilities.length ? (
            <ul className="divide-y divide-steel-100 rounded-sm border border-steel-200">
              {product.compatibilities.map((c, i) => (
                <li key={i} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                  <span><strong>{c.vehicle}</strong> <span className="text-steel-500">· {c.years}</span>{c.notes && <span className="block text-sm text-steel-700">{c.notes}</span>}</span>
                  {c.verified ? <Pill tone="success">Vérifiée</Pill> : <Pill tone="warning">À confirmer</Pill>}
                </li>
              ))}
            </ul>
          ) : <p className="text-steel-700">Aucun véhicule renseigné. Demandez-nous confirmation avant de commander.</p>,
        },
        ...(reviewList ? [{
          id: 'avis', label: `Avis (${reviewList.summary.count})`,
          content: <Reviews list={reviewList} mine={myReview} productId={product.id} path={path} />,
        }] : []),
        {
          id: 'garantie', label: 'Garantie et retours',
          content: (
            <div className="flex max-w-3xl flex-col gap-3">
              <p><strong>Garantie :</strong> {product.warranty ?? 'conditions communiquées par le garage sur demande.'}</p>
              <p>
                {info.returnsDays
                  ? `Vous pouvez demander un retour dans les ${info.returnsDays} jours suivant la réception, pièce non montée et dans son emballage d’origine.`
                  : 'Les retours sont étudiés au cas par cas : contactez le garage.'}{' '}
                {returnsPage && <Link href={`/${returnsPage.slug}` as Route} className="underline">{returnsPage.title}</Link>}
              </p>
            </div>
          ),
        },
      ]} />

      {product.related.length > 0 && (
        <section aria-labelledby="associes">
          <h2 id="associes" className="mb-5 font-display text-3xl font-bold uppercase">Souvent achetés ensemble</h2>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {product.related.map((p) => <li key={p.id}><MiniProductCard product={p} /></li>)}
          </ul>
        </section>
      )}
    </div>
  );
}

type ReviewList = NonNullable<Awaited<ReturnType<typeof listProductReviews>>>;
type MyReview = Awaited<ReturnType<typeof myReviewState>>;

function Reviews({ list, mine, productId, path }: { list: ReviewList; mine: MyReview; productId: string; path: string }) {
  const { summary, items } = list;
  const own = mine?.review;
  return (
    <div className="grid gap-8 lg:grid-cols-[320px_minmax(0,1fr)]">
      <div className="flex flex-col gap-5">
        {summary.average != null ? (
          <div className="flex flex-col gap-3 rounded-sm border border-steel-200 p-5">
            <p className="flex items-baseline gap-2"><span className="font-display text-5xl font-bold text-blue-900">{formatRating(summary.average)}</span><span className="text-steel-500">/ 5</span></p>
            <Stars value={summary.average} size={20} />
            <p className="text-sm text-steel-700">{summary.count} avis de clients ayant reçu cette pièce</p>
            <ul className="flex flex-col gap-1.5" aria-label="Répartition des notes">
              {summary.distribution.map((d) => (
                <li key={d.rating} className="flex items-center gap-2 text-sm">
                  <span className="w-18 flex-none whitespace-nowrap tabular-nums">{d.rating} étoile{d.rating > 1 ? 's' : ''}</span>
                  <span className="h-2 flex-1 overflow-hidden rounded-full bg-steel-100" aria-hidden="true">
                    <span className="block h-full rounded-full bg-yellow-500" style={{ width: `${(d.count / summary.count) * 100}%` }} />
                  </span>
                  <span className="w-6 flex-none text-right text-steel-500 tabular-nums">{d.count}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="text-steel-700">Aucun avis pour l’instant. Seuls les clients ayant reçu la pièce peuvent en donner un.</p>
        )}
        <div className="flex flex-col gap-3 rounded-sm border border-steel-200 bg-steel-50 p-5">
          <p className="font-display text-xl font-bold uppercase">Votre avis</p>
          {!mine ? (
            <p className="text-sm text-steel-700"><Link href={`/connexion?suite=${encodeURIComponent(`${path}#avis`)}` as Route} className="font-semibold">Connectez-vous</Link> pour donner votre avis sur une pièce que vous avez reçue.</p>
          ) : !mine.eligible ? (
            <p className="text-sm text-steel-700">Vous pourrez donner votre avis une fois cette pièce reçue (commande remise).</p>
          ) : (
            <>
              {own?.status === 'pending' && <Alert tone="info" title="En attente de relecture">Votre avis sera publié après validation par notre équipe.</Alert>}
              {own?.status === 'approved' && <Alert tone="success" title="Avis publié">Merci ! Vous pouvez le modifier : il repassera en relecture.</Alert>}
              {own?.status === 'rejected' && <Alert tone="warning" title="Avis non publié">{own.rejectionReason} Vous pouvez le corriger ci-dessous.</Alert>}
              <ReviewForm productId={productId} returnTo={`${path}#avis`} initial={own ? { rating: own.rating, title: own.title, body: own.body } : null} />
            </>
          )}
        </div>
      </div>
      {items.length > 0 && (
        <ul className="flex flex-col divide-y divide-steel-100">
          {items.map((r) => (
            <li key={r.id} className="flex flex-col gap-2 py-5 first:pt-0">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <Stars value={r.rating} />
                {r.title && <strong>{r.title}</strong>}
              </div>
              <p className="whitespace-pre-line text-steel-900">{r.body}</p>
              <p className="flex items-center gap-2 text-sm text-steel-500">
                <span>{r.author} · {formatDate(r.createdAt)}</span>
                <span className="inline-flex items-center gap-1 text-success-700"><BadgeCheck size={16} strokeWidth={1.75} aria-hidden="true" />Achat vérifié</span>
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ChangeLink({ path }: { path: string }) {
  return <Link href={`/vehicule?suite=${encodeURIComponent(path)}` as Route} className="text-sm underline">Changer</Link>;
}

function Box({ tone, icon: Icon, title, action, children }: {
  tone: 'success' | 'warning' | 'danger' | 'info'; icon: typeof ShieldCheck; title: React.ReactNode; action?: React.ReactNode; children: React.ReactNode;
}) {
  const styles = {
    success: 'border-success-200 bg-success-50 text-success-700', warning: 'border-yellow-200 bg-yellow-50 text-yellow-800',
    danger: 'border-danger-200 bg-danger-50 text-danger-700', info: 'border-blue-200 bg-blue-50 text-blue-700',
  }[tone];
  return (
    <div className={`flex gap-3 rounded-sm border p-4 ${styles}`}>
      <Icon size={22} strokeWidth={1.75} className="mt-0.5 flex-none" aria-hidden="true" />
      <div className="flex-1 text-steel-900"><p>{title}</p><p className="text-sm text-steel-700">{children}</p></div>
      {action && <div className="flex-none">{action}</div>}
    </div>
  );
}

function Feature({ icon: Icon, title, children }: { icon: typeof Store; title: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3 p-4">
      <Icon size={22} strokeWidth={1.75} className="flex-none text-blue-600" aria-hidden="true" />
      <span><strong className="block text-sm">{title}</strong><span className="text-sm text-steel-700">{children}</span></span>
    </div>
  );
}
