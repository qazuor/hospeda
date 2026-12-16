import { expect } from 'vitest';
import { buildCanonicalUrl } from '../../src/lib/seo/canonical-url';
import {
    buildArticleLinks,
    buildDestinationPlaceUrl,
    buildLodgingLink,
    buildOrganizationIdentity,
    buildPlaceIdentity,
    buildWebsiteJsonLd
} from '../../src/lib/seo/entity-jsonld';
import { buildEventOfferJsonLd } from '../../src/lib/seo/event-offer-jsonld';
import { serializeJsonLd } from '../../src/lib/seo/jsonld-output';
import { buildVenueStructuredData } from '../../src/lib/seo/venue-jsonld';

/** Configured origin for structured output assertions. */
export const siteUrl = 'https://hospeda.com.ar';

/** Exercises the builders used by the entity components and the shared script serializer. */
export function buildOutputFixtures() {
    const urlFor = (path: string) => buildCanonicalUrl({ path, siteUrl });
    const placeUrl = buildDestinationPlaceUrl({
        slug: 'colon',
        locale: 'es',
        siteUrl
    });
    const lodgingUrl = urlFor('/es/alojamientos/example/');
    const articleUrl = urlFor('/es/publicaciones/example/');
    const eventUrl = urlFor('/es/eventos/example/');
    const lodging = buildLodgingLink({
        url: lodgingUrl,
        destination: { name: 'Colón', url: placeUrl }
    });
    return {
        organization: buildOrganizationIdentity({ siteUrl }),
        website: buildWebsiteJsonLd({
            name: 'Hospeda',
            url: siteUrl,
            inLanguage: ['es', 'en', 'pt']
        }),
        article: { url: articleUrl, ...buildArticleLinks({ url: articleUrl, inLanguage: 'es' }) },
        destination: buildPlaceIdentity({ url: placeUrl }),
        lodging: {
            '@id': lodging.id,
            url: lodgingUrl,
            containedInPlace: lodging.containedInPlace,
            image: [
                '/assets/cover.webp',
                'https://res.cloudinary.com/demo/image/upload/gallery.webp',
                ''
            ],
            address: { addressLocality: 'Colón', streetAddress: '' }
        },
        lodgingPlace: lodging.place ?? {},
        event: {
            url: eventUrl,
            offers: buildEventOfferJsonLd({
                offer: {
                    type: 'Offer',
                    url: eventUrl,
                    priceCurrency: 'ARS',
                    price: 100,
                    availability: 'InStock',
                    validFrom: '2027-01-01'
                }
            })
        },
        venue: buildVenueStructuredData({
            name: 'Example',
            description: '',
            url: urlFor('/es/comer-y-salir/example/'),
            type: 'RESTAURANT',
            image: '/assets/venue.webp'
        })
    };
}

const CANONICAL_FIELDS = new Set(['url', '@id', 'item', 'hasMenu', 'mainEntityOfPage']);
const MEDIA_FIELDS = new Set(['image', 'logo', 'contentUrl', 'thumbnailUrl']);
const EXTERNAL_FIELDS = new Set([
    'sameAs',
    '@context',
    'eventStatus',
    'eventAttendanceMode',
    'availability',
    'dayOfWeek'
]);

/** Validates URL-valued fields, nested references, media, arrays and blank strings. */
export function assertOutput({ data }: { readonly data: Record<string, unknown> }) {
    const serialized: unknown = JSON.parse(serializeJsonLd({ data, siteUrl }));
    visit(serialized);
}

function visit(value: unknown, key = '', media = false): void {
    if (Array.isArray(value)) {
        for (const entry of value) visit(entry, key, media);
    } else if (value !== null && typeof value === 'object') {
        for (const [field, entry] of Object.entries(value)) {
            visit(entry, field, MEDIA_FIELDS.has(field) || (media && field === 'url'));
        }
    } else if (typeof value === 'string') {
        expect(value.trim(), key).not.toBe('');
        if (!media && !CANONICAL_FIELDS.has(key) && !EXTERNAL_FIELDS.has(key)) return;
        expect(value, key).toMatch(/^https:\/\//);
        const url = new URL(value);
        expect(url.hostname, key).not.toMatch(/localhost|^127\.0\.0\.1$|^\[::1\]$/);
        expect(url.pathname, key).not.toContain('//');
        if (!EXTERNAL_FIELDS.has(key)) {
            expect(url.origin, key).toBe(siteUrl);
        }
    }
}
