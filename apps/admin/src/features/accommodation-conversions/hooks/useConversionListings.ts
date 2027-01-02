/**
 * The listings of a conversion (HOS-55, U13.14): what the plan shows of each one, and the search to
 * choose them. It reads only.
 */
import {
    AccommodationAdminSchema,
    type AccommodationMedia,
    AccommodationMediaListOutputSchema,
    ModerationStatusEnum
} from '@repo/schemas';
import { useQueries, useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { fetchApi, paginatedSchema } from '@/lib/api/client';
import { withTimeLimit } from '@/lib/api/time-limit';

const ROOT = '/api/v1/admin/accommodations';
const KEY = 'accommodation-conversion-listings';

/** Only what the plan needs of an amenity or feature: the detail answers the whole row. */
const catalogRowSchema = z.object({ id: z.string(), slug: z.string().nullish() });

const factsSchema = AccommodationAdminSchema.pick({
    id: true,
    name: true,
    summary: true,
    description: true,
    price: true,
    location: true,
    destinationId: true
}).extend({
    cityDestination: z.object({ name: z.string() }).nullish(),
    amenities: z.array(catalogRowSchema).optional(),
    features: z.array(catalogRowSchema).optional()
});

const searchSchema = paginatedSchema(
    AccommodationAdminSchema.pick({
        id: true,
        name: true,
        ownerId: true,
        family: true,
        publicationStatus: true
    })
);

/** A listing of the conversion, with its photos. */
export interface ConversionListingData {
    readonly id: string;
    readonly name: string;
    readonly summary: string;
    readonly description: string;
    readonly address: {
        readonly street: string | null;
        readonly number: string | null;
        readonly destinationId: string | null;
        readonly city: string | null;
    };
    /** The one of its price, if it has one. */
    readonly currency: string | null;
    readonly amenities: readonly { readonly id: string; readonly slug: string }[];
    readonly features: readonly { readonly id: string; readonly slug: string }[];
    readonly photos: readonly AccommodationMedia[];
}

async function fetchListing({
    id,
    signal
}: {
    readonly id: string;
    readonly signal: AbortSignal;
}): Promise<ConversionListingData> {
    const limited = withTimeLimit({ signal });
    const [{ data }, { data: gallery }] = await Promise.all([
        fetchApi({
            path: `/api/v1/admin/accommodations/${id}`,
            schema: factsSchema,
            route: `${ROOT}/:id`,
            signal: limited
        }),
        fetchApi({
            path: `/api/v1/admin/accommodations/${id}/media?state=visible`,
            schema: AccommodationMediaListOutputSchema,
            route: `${ROOT}/:id/media`,
            signal: limited
        })
    ]);
    const slugs = (rows: readonly { readonly id: string; readonly slug?: string | null }[] = []) =>
        rows.map((row) => ({ id: row.id, slug: row.slug ?? row.id }));
    return {
        id: data.id,
        name: data.name,
        summary: data.summary,
        description: data.description,
        address: {
            street: data.location?.street ?? null,
            number: data.location?.number ?? null,
            destinationId: data.destinationId ?? null,
            city: data.cityDestination?.name ?? null
        },
        currency: data.price?.currency ?? null,
        amenities: slugs(data.amenities),
        features: slugs(data.features),
        photos: gallery.media
    };
}

/** What is known of the listings of a conversion. */
export interface ConversionListingsState {
    /** By id. `null` until every one was read. */
    readonly listings: ReadonlyMap<string, ConversionListingData> | null;
    readonly isError: boolean;
    readonly retry: () => void;
}

/** Reads every listing of a conversion with its visible photos. */
export function useConversionListings({
    ids
}: {
    readonly ids: readonly string[];
}): ConversionListingsState {
    return useQueries({
        queries: ids.map((id) => ({
            queryKey: [KEY, 'one', id] as const,
            queryFn: ({ signal }: { readonly signal: AbortSignal }) => fetchListing({ id, signal }),
            staleTime: 0
        })),
        combine: (results) => ({
            listings: results.every(({ data, isFetchedAfterMount }) => data && isFetchedAfterMount)
                ? new Map(results.flatMap(({ data }) => (data ? [[data.id, data] as const] : [])))
                : null,
            isError: results.some(({ isError, data }) => isError && !data),
            retry: () => {
                for (const result of results) if (result.isError) void result.refetch();
            }
        })
    });
}

/** Whether a photo can be a cover: the API refuses one that was not approved. */
export function isApprovedPhoto({ moderationState }: AccommodationMedia): boolean {
    return moderationState === ModerationStatusEnum.APPROVED;
}

/** Listings in a page of the search. */
export const LISTING_SEARCH_PAGE_SIZE = 10;

/**
 * Searches listings by name, page by page.
 *
 * @param input.ownerId - Only the ones of this owner
 * @param input.isSingle - Only common ones, which are the ones that can be joined to another
 */
export function useListingSearch({
    search,
    ownerId,
    isSingle,
    page,
    enabled
}: {
    readonly search: string;
    readonly ownerId: string | undefined;
    readonly isSingle: boolean;
    readonly page: number;
    readonly enabled: boolean;
}) {
    return useQuery({
        queryKey: [KEY, 'search', { search, ownerId, isSingle, page }] as const,
        queryFn: async ({ signal }) => {
            const params = new URLSearchParams();
            if (search) params.set('search', search);
            if (ownerId) params.set('ownerId', ownerId);
            if (isSingle) params.set('family', 'SINGLE');
            params.set('page', String(page));
            params.set('pageSize', String(LISTING_SEARCH_PAGE_SIZE));
            const { data } = await fetchApi({
                path: `/api/v1/admin/accommodations?${params}`,
                schema: searchSchema,
                route: ROOT,
                signal: withTimeLimit({ signal })
            });
            return data;
        },
        enabled
    });
}

/** One listing of the search. */
export type ListingOption = NonNullable<
    ReturnType<typeof useListingSearch>['data']
>['items'][number];
