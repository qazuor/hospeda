import { buildUrl } from '../urls';
import { buildCanonicalUrl, buildSiteOrigin } from './canonical-url';

const context = 'https://schema.org';

/** Shared identity and logo for Hospeda's Organization node. */
export function buildOrganizationIdentity({ siteUrl }: { readonly siteUrl: string }) {
    const url = buildCanonicalUrl({ path: '/', siteUrl });
    return {
        '@id': `${url}#organization`,
        url,
        logo: buildCanonicalUrl({ path: '/android-chrome-512x512.png', siteUrl })
    };
}

/** Builds the site-wide WebSite identity, independent of the homepage locale. */
export function buildWebsiteJsonLd({
    name,
    url,
    inLanguage
}: {
    readonly name: string;
    readonly url: string;
    readonly inLanguage: readonly string[];
}) {
    const siteUrl = buildSiteOrigin({ siteUrl: url });
    const organization = buildOrganizationIdentity({ siteUrl });
    return {
        '@context': context,
        '@type': 'WebSite',
        '@id': `${organization.url}#website`,
        name,
        url: organization.url,
        inLanguage,
        publisher: { '@id': organization['@id'] }
    };
}

/** Person credited by the public post payload, with an optional public profile URL. */
export interface ArticleAuthor {
    readonly name: string;
    readonly url?: string;
}

/** Builds the authorship and page links of an Article or BlogPosting. */
export function buildArticleLinks({
    url,
    author,
    inLanguage
}: {
    readonly url: string;
    readonly author?: ArticleAuthor;
    readonly inLanguage: string;
}) {
    const organization = buildOrganizationIdentity({ siteUrl: url });
    return {
        '@id': `${url}#article`,
        inLanguage,
        mainEntityOfPage: { '@type': 'WebPage', '@id': url },
        author: author?.name.trim()
            ? { '@type': 'Person', name: author.name, url: author.url }
            : { '@id': organization['@id'] },
        publisher: {
            '@type': 'Organization',
            '@id': organization['@id'],
            logo: { '@type': 'ImageObject', url: organization.logo }
        }
    };
}

/** Builds the public destination URL advertised by the sitemap and listing cards. */
export function buildDestinationPlaceUrl({
    slug,
    locale,
    siteUrl
}: {
    readonly slug: string;
    readonly locale: Parameters<typeof buildUrl>[0]['locale'];
    readonly siteUrl: string;
}) {
    return buildCanonicalUrl({ path: buildUrl({ locale, path: `destinos/${slug}` }), siteUrl });
}

/** Builds the destination identity used both on its own page and on lodging pages. */
export function buildPlaceIdentity({
    url,
    schemaType = 'TouristDestination'
}: {
    readonly url: string;
    readonly schemaType?: 'TouristDestination' | 'TouristAttraction';
}) {
    return { '@type': schemaType, '@id': `${url}#place`, url };
}

/** Builds a lodging link and its local destination node together to avoid dangling IDs. */
export function buildLodgingLink({
    url,
    destination
}: {
    readonly url: string;
    readonly destination?: { readonly url: string; readonly name: string };
}) {
    const place = destination?.name.trim()
        ? { ...buildPlaceIdentity({ url: destination.url }), name: destination.name }
        : undefined;
    return {
        id: `${url}#lodging`,
        place: place && { '@context': context, ...place },
        containedInPlace: place && { '@id': place['@id'] }
    };
}

/** Returns an ISO date only when the public payload carries a valid timestamp. */
export function readJsonLdDate({ value }: { readonly value: unknown }) {
    if (!(value instanceof Date) && (typeof value !== 'string' || !value.trim())) return undefined;
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}
