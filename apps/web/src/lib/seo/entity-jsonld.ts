import { BRAND_NAME } from '../constants';
import { buildUrl } from '../urls';
import { buildCanonicalUrl, buildSiteOrigin } from './canonical-url';

const context = 'https://schema.org';

/**
 * Builds the shared identity and logo for Hospeda's Organization node.
 *
 * @param input.siteUrl - Absolute site or page URL from which to derive the site origin.
 * @returns The stable Organization ID, brand name, and absolute home and logo URLs.
 */
export function buildOrganizationIdentity({ siteUrl }: { readonly siteUrl: string }) {
    const url = buildCanonicalUrl({ path: '/', siteUrl });
    return {
        '@id': `${url}#organization`,
        name: BRAND_NAME,
        url,
        logo: buildCanonicalUrl({ path: '/android-chrome-512x512.png', siteUrl })
    };
}

/**
 * Builds the site-wide WebSite identity, independent of the homepage locale.
 *
 * @param input.name - Website display name.
 * @param input.url - Absolute site URL.
 * @param input.inLanguage - Language tags supported by the site.
 * @returns The homepage WebSite node with a reference to the Organization emitted alongside it.
 */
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

/**
 * Builds the authorship and page links of an Article or BlogPosting.
 *
 * @param input.url - Absolute canonical URL of the article page.
 * @param input.author - Real author, if known; a missing or blank name falls back to Hospeda.
 * @param input.inLanguage - Language tag of the article.
 * @returns The article ID, language, page reference, author and publisher with logo.
 */
export function buildArticleLinks({
    url,
    author,
    inLanguage
}: {
    readonly url: string;
    readonly author?: ArticleAuthor;
    readonly inLanguage: string;
}) {
    const { logo, ...identity } = buildOrganizationIdentity({ siteUrl: url });
    const organization = { '@type': 'Organization', ...identity };
    return {
        '@id': `${url}#article`,
        inLanguage,
        mainEntityOfPage: { '@type': 'WebPage', '@id': url },
        author: author?.name.trim()
            ? { '@type': 'Person', name: author.name, url: author.url }
            : organization,
        publisher: {
            ...organization,
            logo: { '@type': 'ImageObject', url: logo }
        }
    };
}

/**
 * Builds the flat destination URL advertised by the sitemap and listing cards.
 *
 * @param input.slug - Destination slug, without its ancestor segments.
 * @param input.locale - Locale of the destination link.
 * @param input.siteUrl - Absolute site URL.
 * @returns The absolute URL used for the Place identity, regardless of the requested route.
 */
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

/**
 * Builds the destination identity used both on its own page and on lodging pages.
 *
 * @param input.url - Absolute public URL used to identify the Place.
 * @param input.schemaType - Schema.org type; defaults to TouristDestination.
 * @returns The Place type, stable ID and URL.
 */
export function buildPlaceIdentity({
    url,
    schemaType = 'TouristDestination'
}: {
    readonly url: string;
    readonly schemaType?: 'TouristDestination' | 'TouristAttraction';
}) {
    return { '@type': schemaType, '@id': `${url}#place`, url };
}

/**
 * Builds a lodging link and its local destination node together to avoid dangling IDs.
 *
 * @param input.url - Absolute canonical URL of the lodging page.
 * @param input.destination - Destination URL and name, if known.
 * @returns The lodging ID and, when the destination has a name, its Place node and reference.
 */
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

/**
 * Reads a timestamp from a public entity payload.
 *
 * @param input.value - Raw payload value; only dates and nonblank strings are accepted.
 * @returns An ISO timestamp, or undefined if the value is absent or invalid.
 */
export function readJsonLdDate({ value }: { readonly value: unknown }) {
    if (!(value instanceof Date) && (typeof value !== 'string' || !value.trim())) return undefined;
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}
