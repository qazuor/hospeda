/**
 * Public accommodation list endpoint
 * Returns paginated list of public accommodations with filtering, search, and sorting.
 *
 * Supported filters (all wired through to the model via service.search()):
 * - type: accommodation type (direct column match)
 * - family: SINGLE (common listings) or MULTI (complexes and hotels); absent, all (HOS-55)
 * - isFeatured: featured flag (derived from `featuredByEntitlement`)
 * - destinationId: filter by destination (direct column match)
 * - ancestorId: every destination in that one's subtree, itself included
 *   (HOS-3154: a department lists its cities' accommodations). AND-ed with
 *   destinationId when both are sent.
 * - q: full-text search on name and description
 * - minPrice, maxPrice: price range (JSONB field)
 * - currency: currency of the stored price (legacy currency-less prices are ARS)
 * - createdAfter, createdBefore: inclusive created_at bounds (>= / <=)
 * - minGuests, maxGuests: guest capacity range (JSONB extraInfo.capacity)
 * - minBedrooms, maxBedrooms: bedroom count range (JSONB extraInfo.bedrooms)
 * - minBathrooms, maxBathrooms: bathroom count range (JSONB extraInfo.bathrooms)
 * - minRating: minimum average rating
 * - amenities: array of amenity UUIDs (EXISTS subquery filter)
 * - features: array of feature UUIDs (EXISTS subquery filter)
 *
 * Sorting:
 * - `sortBy`/`sortOrder`: legacy single-column sort. Whitelisted via `sanitizeSortBy`.
 * - `sorts`: multi-column compound sort, `?sorts=field:order,field:order` (max 5).
 *           Whitelisted via `sanitizeSorts`. Takes precedence over `sortBy`.
 * - `featuredFirst`: FORCED to `true` server-side. Featured accommodations are
 *           ALWAYS returned before non-featured within any sort. The client
 *           cannot opt out — any `?featuredFirst=false` is ignored.
 * - Stable `id DESC` tiebreaker is appended by the model to guarantee
 *           deterministic pagination across pages when leading sort keys tie.
 */

import {
    findUnitSummariesForPage,
    type ListingUnitSummary,
    ownerPromotionTouristModel,
    type PromotionPresence,
    type UnitGroupMatchParams
} from '@repo/db';
import {
    type AccommodationFamily,
    AccommodationPublicListItemSchema,
    type AccommodationSearchHttp,
    AccommodationSearchHttpSchema,
    httpToDomainAccommodationSearch,
    type SortField,
    type UnitNoun,
    VerticalEnum
} from '@repo/schemas';
import { AccommodationService, SearchHistoryService, ServiceError } from '@repo/service-core';
import { resolvePublicIsFeatured } from '../../../utils/accommodation-featured';
import { createGuestActor, getActorFromContext, isGuestActor } from '../../../utils/actor';
import { readEffectiveKeys } from '../../../utils/listing-access/user-gate';
import { apiLogger } from '../../../utils/logger';
import { extractPaginationParams, getPaginationResponse } from '../../../utils/pagination';
import { projectPublicAccommodationPage } from '../../../utils/public-accommodation-projection';
import { createPublicListRoute } from '../../../utils/route-factory';
import { resolveQuickAmenityFlags } from './quick-amenity-resolver';

const accommodationService = new AccommodationService({ logger: apiLogger });
const searchHistoryService = new SearchHistoryService({ logger: apiLogger });

/**
 * Allowed sort fields for public accommodation list.
 *
 * `mostSaved` and `price` are synthetic fields handled by the model:
 * - `mostSaved` runs a correlated subquery against `user_bookmarks` and
 *   depends on `idx_user_bookmarks_entity_active` (SPEC-098 T-008 / T-052,
 *   migration `0019_user_bookmarks_entity_active_index.sql`).
 * - `price` extracts the base nightly price from the JSONB `price` column
 *   via `(price->>'price')::numeric` with NULLS LAST so unpriced rows do
 *   not dominate the first page of an ascending sort.
 *
 * Other entries map directly to columns on the `accommodations` table.
 */
const ALLOWED_SORT_FIELDS = new Set([
    'name',
    'createdAt',
    'averageRating',
    'reviewsCount',
    'isFeatured',
    'mostSaved',
    'price',
    // Synthetic sort field — orders by haversine distance from the
    // (latitude, longitude) center. Silently dropped by the model layer when
    // no center is supplied, so it stays inert until the user activates the
    // geo-radius filter.
    'distance'
]);

/**
 * Validates the sortBy field against the allowed public sort columns.
 * Returns undefined if the field is not in the allow-list to prevent
 * sorting on internal or sensitive columns.
 *
 * Guards the legacy single-sort fallback path. Coexists with `sanitizeSorts`;
 * both share `ALLOWED_SORT_FIELDS` as the single source of truth.
 */
function sanitizeSortBy(sortBy: string | undefined): string | undefined {
    if (sortBy && ALLOWED_SORT_FIELDS.has(sortBy)) {
        return sortBy;
    }
    return undefined;
}

/**
 * Filters the multi-column `sorts[]` array against the public allow-list.
 * Any entry whose `field` is not whitelisted is silently dropped. If the
 * resulting array is empty, returns `undefined` so the model falls back to
 * `sortBy`/`sortOrder` (and then to the stable `id DESC` tiebreaker).
 */
export function sanitizeSorts(sorts: SortField[] | undefined): SortField[] | undefined {
    if (!sorts) return undefined;
    const filtered = sorts.filter((s) => ALLOWED_SORT_FIELDS.has(s.field));
    return filtered.length > 0 ? filtered : undefined;
}

/**
 * GET /api/v1/public/accommodations
 * List accommodations - Public endpoint
 *
 * All filter params from AccommodationSearchHttpSchema are converted to the
 * domain search input via httpToDomainAccommodationSearch and forwarded to
 * accommodationService.search(), which delegates to model.search() with
 * full support for price ranges, capacity ranges, rating, and amenity filters.
 */
export const publicListAccommodationsRoute = createPublicListRoute({
    method: 'get',
    path: '/',
    summary: 'List accommodations',
    description: 'Returns a paginated list of public accommodations',
    tags: ['Accommodations'],
    requestQuery: AccommodationSearchHttpSchema.shape,
    responseSchema: AccommodationPublicListItemSchema,
    handler: async (ctx, _params, _body, query) => {
        const actor = getActorFromContext(ctx);
        const { page, pageSize } = extractPaginationParams(query || {});

        // Convert all HTTP query params to domain search input.
        // This maps: type, isFeatured, destinationId, q, minPrice, maxPrice,
        // minGuests, maxGuests, minBedrooms, maxBedrooms, minBathrooms,
        // maxBathrooms, minRating, maxRating, amenities, createdAfter,
        // createdBefore, sortBy, sortOrder,
        // currency, latitude, longitude, radius, checkIn, checkOut.
        const httpQuery = (query ?? {}) as AccommodationSearchHttp;
        const domainParams = httpToDomainAccommodationSearch(httpQuery);

        // Resolve the public boolean shortcut flags (`hasWifi`, `hasPool`,
        // `hasParking`) to `anyAmenityGroups`. Slug→ID lookup is cached for the
        // lifetime of the API process. Each flag becomes one inner array (OR
        // within), and the model AND-joins the groups so multiple toggles narrow
        // the result set as expected. `allowsPets` is NOT one of them (HOS-2060):
        // pets are a house rule read from the `policies` JSONB, not an amenity,
        // so the flag travels as its own domain param.
        const quickAmenityGroups = await resolveQuickAmenityFlags({
            hasWifi: httpQuery.hasWifi,
            hasPool: httpQuery.hasPool,
            hasParking: httpQuery.hasParking
        });

        // Shared with the unit summary below: `matchedPlaces` must be the sum the filter used.
        const filterParams = {
            ...domainParams,
            ...(quickAmenityGroups.length > 0 ? { anyAmenityGroups: quickAmenityGroups } : {}),
            ...(httpQuery.allowsPets === true ? { allowsPets: true } : {})
        };

        // Enforce the public allow-list for sort fields to prevent sorting
        // on internal or sensitive columns.
        const safeSortBy = sanitizeSortBy(domainParams.sortBy);

        // HOS-353: resolve visibility against a GUEST actor, never the caller.
        //
        // `_executeSearch` derives `publishedOnly` from the actor (V6.9b: off only
        // for an owner reading their own scope, who then gets unpublished rows).
        // When this was written the same derivation also widened the result for
        // a VIP or a holder of ACCOMMODATION_VIEW_ALL. This route is the first entry of
        // PUBLIC_CACHE_ENDPOINTS and its cache key carries no actor, so that widened
        // response is then replayed to every anonymous visitor for the TTL. The
        // service behavior is correct and stays as it is — it is load-bearing for
        // the protected and admin tiers; what must not vary is what a SHARED-cached
        // handler asks for. Same shape as `getByDestination` and
        // `getTopRatedByDestination`, which already resolve against a guest actor.
        //
        // The real `actor` is still used below for the search-history side effect:
        // that is a per-caller WRITE, not part of the cached payload.
        const result = await accommodationService.search(createGuestActor(), {
            ...filterParams,
            page,
            pageSize,
            sortBy: safeSortBy,
            sortOrder: safeSortBy ? (domainParams.sortOrder ?? 'asc') : undefined,
            sorts: sanitizeSorts(domainParams.sorts),
            // Forced server-side: featured accommodations always appear first on
            // the public listing, regardless of what the client requested in the
            // `?featuredFirst=...` query parameter.
            featuredFirst: true
        });

        if (result.error) {
            throw new ServiceError(result.error.code, result.error.message);
        }

        // SPEC-289 write-hook: record only for authenticated actors with effective history access.
        // This remains fire-and-forget so history lookup cannot delay or break the public search.
        if (!isGuestActor(actor)) {
            void (async () => {
                const access = await readEffectiveKeys({
                    userId: actor.id,
                    vertical: VerticalEnum.TOURIST,
                    keys: ['can_view_search_history']
                });
                if (!access.can_view_search_history) return;
                await searchHistoryService.record(actor, {
                    queryText: httpQuery.q ?? null,
                    filters: {
                        destinationId: httpQuery.destinationId,
                        minPrice: httpQuery.minPrice,
                        maxPrice: httpQuery.maxPrice,
                        currency: httpQuery.currency,
                        minGuests: httpQuery.minGuests,
                        maxGuests: httpQuery.maxGuests,
                        minBedrooms: httpQuery.minBedrooms,
                        maxBedrooms: httpQuery.maxBedrooms,
                        minBathrooms: httpQuery.minBathrooms,
                        maxBathrooms: httpQuery.maxBathrooms,
                        minRating: httpQuery.minRating,
                        maxRating: httpQuery.maxRating,
                        isFeatured: httpQuery.isFeatured,
                        hasPool: httpQuery.hasPool,
                        hasWifi: httpQuery.hasWifi,
                        allowsPets: httpQuery.allowsPets,
                        hasParking: httpQuery.hasParking,
                        type: httpQuery.type,
                        types: httpQuery.types,
                        amenities: httpQuery.amenities,
                        features: httpQuery.features,
                        checkIn: httpQuery.checkIn ? new Date(httpQuery.checkIn) : undefined,
                        checkOut: httpQuery.checkOut ? new Date(httpQuery.checkOut) : undefined
                    },
                    resultCount: result.data?.total ?? null
                });
            })().catch((err: unknown) => {
                apiLogger.warn(
                    'SPEC-289 write-hook: search history record failed (fire-and-forget)',
                    err instanceof Error ? err.message : String(err)
                );
            });
        }

        // Apply owner-effective paid-field grants before building the public page.
        const rawItems = result.data?.items || [];

        const { items: gatedItems, aiChatByOwner } = await projectPublicAccommodationPage({
            listings: rawItems,
            onEffectiveSetFailure: () => ctx.header('Cache-Control', 'no-store')
        });
        const promotionPresence = await readAccommodationPromotionPresence({ listings: rawItems });
        const unitSummaries = await readUnitSummaries({ listings: rawItems, params: filterParams });
        const items = rawItems.map((item, index) => ({
            ...gatedItems[index],
            ...buildUnitFields({ listing: item, summary: unitSummaries.get(item.id) }),
            // HOS-929: the public `isFeatured` is derived from `featuredByEntitlement`
            // (the only featuring source since HOS-1419); the raw column itself is
            // stripped by the public schema (never in its pick).
            isFeatured: resolvePublicIsFeatured(item as { featuredByEntitlement?: boolean }),
            hasAiChat: aiChatByOwner.get(item.ownerId ?? '') ?? false,
            // HOS-2589 D-6: presence only (no content, no quota), the same for every
            // reader, so it stays in this actor-blind cached response.
            hasFreePromotion: promotionPresence.get(item.id)?.hasFreePromotion ?? false,
            hasVipPromotion: promotionPresence.get(item.id)?.hasVipPromotion ?? false
        }));

        return {
            items,
            pagination: getPaginationResponse(result.data?.total || 0, { page, pageSize })
        };
    },
    options: {
        customRateLimit: { requests: 200, windowMs: 60000 }
    }
});

/**
 * Search-badge presence of the page's accommodations (HOS-2589 D-6, AC-33). A failed
 * read degrades to «no badge» and is logged: it must never fail the search.
 *
 * @param params - `listings`: the page's raw rows (`id`, `ownerId`).
 * @returns Presence per accommodation id.
 */
async function readAccommodationPromotionPresence({
    listings
}: {
    readonly listings: readonly { readonly id: string; readonly ownerId?: string | null }[];
}): Promise<ReadonlyMap<string, PromotionPresence>> {
    try {
        return await ownerPromotionTouristModel.findAccommodationPromotionPresence({
            listings: listings.flatMap((listing) =>
                listing.ownerId ? [{ id: listing.id, ownerId: listing.ownerId }] : []
            )
        });
    } catch (error) {
        apiLogger.warn(
            { error: error instanceof Error ? error.message : String(error) },
            'HOS-2589: promotion presence read failed; badges omitted'
        );
        return new Map();
    }
}

/** The columns of HOS-55 in a listing row. The domain type does not declare them. */
type FamilyColumns = {
    readonly family?: AccommodationFamily;
    readonly unitNoun?: UnitNoun | null;
};

/** Whether a row is a complex or hotel. */
function hasUnits(listing: FamilyColumns): boolean {
    return (listing.family ?? 'SINGLE') !== 'SINGLE';
}

/**
 * Unit summary of the page's complexes and hotels (HOS-55), in one query for the
 * page and none when it has only common listings. Unlike the promotion badges, a
 * failure is thrown: without its summary a complex would look like a common listing.
 *
 * @param params - `listings`: the page's raw rows; `params`: the search that found them.
 * @returns The summary per accommodation id.
 */
async function readUnitSummaries({
    listings,
    params
}: {
    readonly listings: readonly { readonly id: string }[];
    readonly params: UnitGroupMatchParams;
}): Promise<ReadonlyMap<string, ListingUnitSummary>> {
    const accommodationIds = listings
        .filter((listing) => hasUnits(listing as FamilyColumns))
        .map(({ id }) => id);
    if (accommodationIds.length === 0) return new Map();
    return findUnitSummariesForPage({ accommodationIds, params });
}

/**
 * The unit fields of one item. In a common listing they are `undefined`, which
 * removes the raw columns, so its payload stays the one it had before HOS-55.
 */
function buildUnitFields({
    listing,
    summary
}: {
    readonly listing: object;
    readonly summary: ListingUnitSummary | undefined;
}) {
    const { family, unitNoun } = listing as FamilyColumns;
    if (!hasUnits({ family })) return { family: undefined, unitNoun: undefined };
    return { family, unitNoun, ...summary };
}
