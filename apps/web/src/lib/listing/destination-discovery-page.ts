import { buildEntityCacheTags, CACHE_TAG_COLLECTIONS } from '@repo/cache-tags';
import { listDestinationDiscovery, toDiscoveryCards } from '@/lib/api/discovery-listings';
import { destinationsApi, experiencesApi, venueApi } from '@/lib/api/endpoints';
import { hasOnlyPaginationParams } from '@/lib/cache/listing-cache';
import {
    applyCacheHeaders,
    markResponseDegraded,
    markResponseDegradedFromApi
} from '@/lib/cache/response-cache';
import { buildUrl } from '@/lib/urls';
import { type DiscoveryVertical, destinationDiscoveryPath } from './discovery-verticals';
import { buildPaginationLinks, isPageOutOfRange, parsePageParam } from './listing-pagination';

/** Load session-blind listing data and canonical metadata for either destination subpage. */
export async function loadDestinationDiscoveryPage({
    slug,
    vertical,
    locals,
    headers,
    url
}: {
    readonly slug: string | undefined;
    readonly vertical: DiscoveryVertical;
    readonly locals: App.Locals;
    readonly headers: Headers;
    readonly url: URL;
}) {
    if (!slug) return { kind: 'not-found' } as const;
    const page = parsePageParam({ pageParam: url.searchParams.get('page') ?? '1' });
    if (page === null) return { kind: 'not-found' } as const;

    const destination = await destinationsApi.getBySlug({ slug });
    if (!destination.ok) return { kind: 'not-found' } as const;
    const { id, name } = destination.data;
    const api = vertical === 'venue' ? venueApi : experiencesApi;
    const [result, ranking] = await Promise.all([
        listDestinationDiscovery({ destinationId: id, vertical, page, pageSize: 20 }),
        page === 1 ? api.getTopRatedByDestination({ destinationId: id }) : null
    ]);
    const totalPages = result.ok ? result.data.pagination.totalPages : null;
    if (isPageOutOfRange({ page, totalPages })) return { kind: 'not-found' } as const;

    applyCacheHeaders({
        locals,
        headers,
        cacheable: result.ok && hasOnlyPaginationParams({ searchParams: url.searchParams }),
        cacheClass: 'catalog',
        tags: [
            CACHE_TAG_COLLECTIONS[vertical],
            ...buildEntityCacheTags({ entity: 'destination', slug, id })
        ]
    });
    markResponseDegradedFromApi({ locals, results: [destination, result] });
    if (ranking && (!ranking.ok || ranking.degraded)) markResponseDegraded({ locals });

    const locale = locals.locale;
    const basePath = buildUrl({ locale, path: destinationDiscoveryPath({ slug, vertical }) });
    const cards = result.ok ? toDiscoveryCards({ items: result.data.items, vertical, locale }) : [];
    return {
        kind: 'listing',
        vertical,
        locale,
        slug,
        name,
        page,
        basePath,
        cards,
        topRatedItems: selectTopRated({
            items: ranking?.ok ? ranking.data.data : [],
            total: result.ok ? result.data.pagination.total : 0
        }),
        total: result.ok ? result.data.pagination.total : 0,
        totalPages: totalPages ?? 0,
        links: buildPaginationLinks({ basePath, page, totalPages: totalPages ?? 0 }),
        error: result.ok ? null : result.error
    } as const;
}

/**
 * «Best rated» only means something with reviews, and only when it is a
 * selection: a block holding every listing of the grid below just repeats it.
 */
function selectTopRated({
    items,
    total
}: {
    readonly items: readonly Record<string, unknown>[];
    readonly total: number;
}): readonly Record<string, unknown>[] {
    const rated = items.filter((item) => Number(item.reviewsCount) > 0);
    return rated.length < total ? rated : [];
}

/** Data for the shared destination listing view after the route has handled 404s. */
export type DestinationDiscoveryListing = Extract<
    Awaited<ReturnType<typeof loadDestinationDiscoveryPage>>,
    { readonly kind: 'listing' }
>;
