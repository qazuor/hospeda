import {
    parseExperiencePriceFilter,
    toExperiencePriceApiParams
} from '@/lib/experience/experience-price-filter';
import { resolveVenueBusinessLineCollection } from '@/lib/venue/business-line-collection';

const PAGE_SIZE = 20;
const SORT_OPTIONS = {
    featured: { sortBy: 'isFeatured', sortOrder: 'desc' },
    ratingDesc: { sortBy: 'averageRating', sortOrder: 'desc' },
    newest: { sortBy: 'createdAt', sortOrder: 'desc' },
    nameAsc: { sortBy: 'name', sortOrder: 'asc' }
} as const;

function readListingQuery({ searchParams }: { readonly searchParams: URLSearchParams }) {
    const sortKey = searchParams.get('sortBy') ?? 'featured';
    const sort = Object.hasOwn(SORT_OPTIONS, sortKey)
        ? SORT_OPTIONS[sortKey as keyof typeof SORT_OPTIONS]
        : SORT_OPTIONS.featured;
    const minRating = searchParams.get('minRating');
    return {
        sortKey,
        query: {
            page: Math.max(1, Number(searchParams.get('page')) || 1),
            pageSize: PAGE_SIZE,
            q: searchParams.get('q') ?? undefined,
            destinationId: searchParams.get('destinationId') ?? undefined,
            type: searchParams.get('type') ?? undefined,
            isFeatured: searchParams.get('isFeatured') === 'true' ? true : undefined,
            minRating: minRating ? Number(minRating) : undefined,
            // Forward raw CSV values; the public endpoints validate the UUIDs.
            amenities: searchParams.get('amenities') ?? undefined,
            features: searchParams.get('features') ?? undefined,
            ...sort
        }
    };
}

/** Maps either venue listing URL (general or rubro) to its public API query and UI sort state. */
export function readVenueListingQuery({ url }: { readonly url: URL }) {
    const { query, sortKey } = readListingQuery({ searchParams: url.searchParams });
    const rubro = /^\/[^/]+\/comer-y-salir\/rubro\/([^/]+)\/?$/.exec(url.pathname)?.[1];
    const collection = resolveVenueBusinessLineCollection({ urlSlug: rubro });
    return {
        sortKey,
        query: {
            ...query,
            priceRange: url.searchParams.get('priceRange') ?? undefined,
            businessLine: collection?.businessLine
        }
    };
}

/** Maps the experience listing URL to its public API query and UI sort/price state. */
export function readExperienceListingQuery({ url }: { readonly url: URL }) {
    const { query, sortKey } = readListingQuery({ searchParams: url.searchParams });
    const priceFilter = parseExperiencePriceFilter({ searchParams: url.searchParams });
    return {
        sortKey,
        priceFilter,
        query: { ...query, ...toExperiencePriceApiParams({ values: priceFilter }) }
    };
}
