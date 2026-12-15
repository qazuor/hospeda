import type { SupportedLocale } from '@/lib/i18n';
import type { DiscoveryVertical } from '@/lib/listing/discovery-verticals';
import { apiClient } from './client';
import { experiencesApi, venueApi } from './endpoints';
import type { ExperienceCardData, VenueCardData } from './transforms';
import { toExperienceCardProps, toVenueCardProps } from './transforms';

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

/** Fetch entitlement-featured listings only; never fill the home grid with organic cards. */
export function listFeaturedDiscovery({
    vertical,
    pageSize
}: {
    readonly vertical: DiscoveryVertical;
    readonly pageSize: number;
}) {
    const api = vertical === 'venue' ? venueApi : experiencesApi;
    return api.list({ isFeatured: true, pageSize, sortBy: 'averageRating', sortOrder: 'desc' });
}
