import type { SupportedLocale } from '@/lib/i18n';
import type { DiscoveryVertical } from '@/lib/listing/discovery-verticals';
import { apiClient } from './client';
import { experiencesApi, venueApi } from './endpoints';
import type { ExperienceCardData, VenueCardData } from './transforms';
import { toExperienceCardProps, toVenueCardProps } from './transforms';
import type { ApiResult } from './types';

/** A public listing already mapped to its corresponding card's props. */
export type DiscoveryCard =
    | { readonly vertical: 'venue'; readonly data: VenueCardData }
    | { readonly vertical: 'experience'; readonly data: ExperienceCardData };

/** Map public API rows to the appropriate locale-aware card props. */
export function toDiscoveryCards({
    items,
    vertical,
    locale
}: {
    readonly items: readonly object[];
    readonly vertical: DiscoveryVertical;
    readonly locale: SupportedLocale;
}): readonly DiscoveryCard[] {
    return items.map((raw) => {
        const item = raw as Record<string, unknown>;
        return vertical === 'venue'
            ? { vertical, data: toVenueCardProps({ item, locale }) }
            : { vertical, data: toExperienceCardProps({ item, locale }) };
    });
}

/** Read one page from the public destination-specific endpoint, without session data. */
export function listDestinationDiscovery({
    destinationId,
    vertical,
    page,
    pageSize
}: {
    readonly destinationId: string;
    readonly vertical: DiscoveryVertical;
    readonly page: number;
    readonly pageSize: number;
}) {
    const resource = vertical === 'venue' ? 'venues' : 'experiences';
    return apiClient.getList<Record<string, unknown>>({
        path: `/api/v1/public/${resource}/destination/${encodeURIComponent(destinationId)}`,
        params: { page, pageSize }
    });
}

/** The selected homepage grid and the reason these cards are shown. */
export interface HomeDiscoverySelection {
    readonly mode: 'featured' | 'topRated' | 'newest';
    readonly cards: readonly DiscoveryCard[];
}

/** Fetch the highest-priority non-empty home grid, without mixing paid and organic cards. */
export async function listHomeDiscovery({
    vertical,
    locale,
    pageSize
}: {
    readonly vertical: DiscoveryVertical;
    readonly locale: SupportedLocale;
    readonly pageSize: number;
}): Promise<ApiResult<HomeDiscoverySelection | undefined>> {
    const api = vertical === 'venue' ? venueApi : experiencesApi;
    // The public lists force entitlement-featured first, then apply the requested
    // sort before paginating. With no featured cards, this is the global rating order.
    const ranked = await api.list({ pageSize, sortBy: 'averageRating', sortOrder: 'desc' });
    if (!ranked.ok) return ranked;

    const rankedCards = toDiscoveryCards({ items: ranked.data.items, vertical, locale });
    const featured = rankedCards.filter(({ data }) => data.isFeatured);
    if (featured.length > 0) return { ...ranked, data: { mode: 'featured', cards: featured } };

    // The public aggregates count approved reviews only. Unrated listings have
    // rating zero and sort after rated listings; they do not fill this grid.
    const rated = rankedCards.filter(({ data }) => data.reviewsCount > 0);
    if (rated.length > 0) return { ...ranked, data: { mode: 'topRated', cards: rated } };
    if (rankedCards.length === 0 || ranked.degraded) return { ...ranked, data: undefined };

    const newest = await api.list({ pageSize, sortBy: 'createdAt', sortOrder: 'desc' });
    if (!newest.ok) return newest;

    const newestCards = toDiscoveryCards({ items: newest.data.items, vertical, locale });
    // A listing can gain featured status between reads. Keep the grid exclusive
    // in that case as well; an organic block must never show its featured badge.
    const newlyFeatured = newestCards.filter(({ data }) => data.isFeatured);
    if (newlyFeatured.length > 0) {
        return { ...newest, data: { mode: 'featured', cards: newlyFeatured } };
    }
    return {
        ...newest,
        data: newestCards.length > 0 ? { mode: 'newest', cards: newestCards } : undefined
    };
}

/**
 * The heading of a homepage discovery block: it names what it lists (places or
 * experiences) in every mode, organic ones included (P-213).
 */
export function resolveHomeDiscoveryTitle({
    vertical,
    mode,
    t
}: {
    readonly vertical: DiscoveryVertical;
    readonly mode: HomeDiscoverySelection['mode'];
    readonly t: (key: string) => string;
}): string {
    return mode === 'featured'
        ? t(`home.featuredDiscovery.${vertical}.title`)
        : t(`home.discoveryFallback.${vertical}.${mode}`);
}
