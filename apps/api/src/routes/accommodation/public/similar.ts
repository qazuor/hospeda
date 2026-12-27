/**
 * GET /api/v1/public/accommodations/:id/similar
 * Returns accommodations similar to the given one, matched by type or destination.
 */
import {
    accommodationMediaModel,
    accommodations,
    buildUnitGroupMatchClause,
    findUnitSummariesForPage,
    getDb,
    type ListingUnitSummary
} from '@repo/db';
import {
    ACCOMMODATION_FAMILY_FILTERS,
    type AccommodationFamily,
    AccommodationPublicListItemSchema,
    PublicationStatusEnum,
    ServiceErrorCode,
    type UnitNoun
} from '@repo/schemas';
import { composeAccommodationMedia, ServiceError } from '@repo/service-core';
import { and, desc, eq, isNull, ne, or, type SQL } from 'drizzle-orm';
import type { Context } from 'hono';
import { z } from 'zod';

import { resolvePublicIsFeatured } from '../../../utils/accommodation-featured';
import { projectPublicAccommodations } from '../../../utils/public-accommodation-projection';
import { createPublicRoute } from '../../../utils/route-factory';

/**
 * GET /api/v1/public/accommodations/:id/similar
 * Public endpoint - no auth required
 */
export const publicGetSimilarRoute = createPublicRoute({
    method: 'get',
    path: '/{id}/similar',
    summary: 'Get similar accommodations',
    description: 'Returns accommodations similar to the given one by type or destination',
    tags: ['Accommodations'],
    requestParams: {
        id: z.string().uuid()
    },
    requestQuery: {
        limit: z.coerce.number().int().min(1).max(12).default(6).optional(),
        // HOS-55: common listings only, or complexes and hotels only. Absent: all.
        family: z.enum(ACCOMMODATION_FAMILY_FILTERS).optional()
    },
    responseSchema: z.array(AccommodationPublicListItemSchema),
    handler: async (
        ctx: Context,
        params: Record<string, unknown>,
        _body: unknown,
        query?: Record<string, unknown>
    ) => {
        const id = params.id as string;
        const limit = Math.min(Number(query?.limit) || 6, 12);
        const family = query?.family as 'SINGLE' | 'MULTI' | undefined;

        /**
         * @remarks getDb() is used directly here because no service method exposes
         * the two-step similarity pattern: (1) fetch the source accommodation's type
         * and destinationId, then (2) query with OR(same-type, same-destination) plus
         * exclusion of the source record. AccommodationService.search() would require
         * two separate calls and does not support the OR condition between type and
         * destinationId simultaneously.
         */
        const db = getDb();

        // Fetch current accommodation to get type and destinationId.
        // HOS-288: a bare `eq(id)` answered 200 with a full recommendation list for a
        // soft-deleted or unpublished id. With these predicates the row is simply not
        // found and the NOT_FOUND throw right below fires.
        //
        // For an unpublished listing that closes an enumeration oracle. For soft-deleted it does
        // NOT — `checkCanViewAccommodation` deliberately answers 410 GONE on
        // `/accommodations/:slug` for a formerly-PUBLIC deleted listing so crawlers
        // deindex it (HOS-117 T-022), i.e. existence is disclosed there by design. The
        // same id therefore yields 410 from `getById` and 404 here. That divergence is
        // deliberate — a recommendation sub-resource is not an indexed canonical URL, so
        // it has nothing to deindex — but it IS a divergence, not an anti-enumeration win.
        //
        // The predicates are not merely "the same ones the similarity query uses" — they
        // are forced. This route sits under the `/api/v1/public/accommodations` prefix in
        // `PUBLIC_CACHE_ENDPOINTS`, and `generateCacheKey` builds public keys as
        // `public:${path}${query}` with NO Authorization component, while `cacheMiddleware`
        // is mounted BEFORE `authMiddleware` so a cache HIT never reaches the handler at
        // all. The response is therefore shared across actors and the handler MUST be
        // actor-blind: it may only ever return what an anonymous caller may see. That also
        // rules out making this lookup actor-aware to serve owner previews — doing so
        // would turn the leak into cache poisoning.
        //
        // Accepted cost: a token-bearing owner or VIP asking `/similar` for their own
        // unpublished listing now gets 404 instead of recommendations. No first-party
        // regression — `apps/web` issues this SSR call with no cookie header, so it is
        // already anonymous, and the section degrades to empty via `Promise.allSettled`.
        const current = await db
            .select({
                type: accommodations.type,
                destinationId: accommodations.destinationId
            })
            .from(accommodations)
            .where(
                and(
                    eq(accommodations.id, id),
                    isNull(accommodations.deletedAt),
                    eq(accommodations.publicationStatus, PublicationStatusEnum.PUBLISHED)
                )
            )
            .limit(1);

        const source = current[0];
        if (!source) {
            throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Accommodation not found');
        }

        const { type, destinationId } = source;

        // Build OR condition: same type OR same destination
        const similarityConditions = [];
        if (type) {
            similarityConditions.push(eq(accommodations.type, type));
        }
        if (destinationId) {
            similarityConditions.push(eq(accommodations.destinationId, destinationId));
        }

        if (similarityConditions.length === 0) {
            return [];
        }

        // Use the relational query builder so the `destination` relation is
        // eager-loaded in the same round trip. Without this the consumer cards
        // (Web app) cannot show the destination name and fall back to "—".
        const orCondition = or(...similarityConditions) as SQL<unknown>;
        const conditions: SQL<unknown>[] = [
            orCondition,
            ne(accommodations.id, id),
            // V6.9b (HOS-1641): PUBLISHED is the only public state.
            eq(accommodations.publicationStatus, PublicationStatusEnum.PUBLISHED),
            // HOS-288: soft-deleted rows must never reach a public response.
            // `AccommodationModel` defaults to excluding them on findAll/count/
            // findAllWithRelations, but this handler is a RAW relational query on
            // `getDb()` (see the @remarks above on why no model method fits the
            // two-step OR-similarity pattern), so the model default cannot reach
            // it and the predicate has to be written out here.
            isNull(accommodations.deletedAt),
            // HOS-55: a complex or hotel only matches with at least one operative unit
            // (published and in service). A common listing passes as before.
            or(
                eq(accommodations.family, 'SINGLE'),
                buildUnitGroupMatchClause({ params: {} })
            ) as SQL<unknown>
        ];
        if (family !== undefined) {
            conditions.push(
                family === 'SINGLE'
                    ? eq(accommodations.family, 'SINGLE')
                    : ne(accommodations.family, 'SINGLE')
            );
        }
        const where = and(...conditions) as SQL<unknown>;

        const rows = await db.query.accommodations.findMany({
            where,
            // SPEC-187 data-level omission: richDescription is a PREMIUM field
            // gated per-owner by the entitlement system. Similar-card listings do
            // NOT render it, so we exclude it at the query layer (fail-closed —
            // independent of any schema-level change). Also exclude internal admin
            // and audit columns that are never part of a public card payload.
            columns: {
                id: true,
                slug: true,
                name: true,
                summary: true,
                description: true,
                type: true,
                // HOS-55: what the card says about the units of a complex or hotel.
                family: true,
                unitNoun: true,
                // HOS-929: the featuring source behind the public `isFeatured`
                // (SPEC-292, renamed SPEC-309 OQ-3). This raw query bypasses the
                // service/model layer entirely, so nothing else selects it for this
                // route — it must be explicit here or every similar listing reads
                // as not featured.
                featuredByEntitlement: true,
                // SPEC-291 Phase 3b: select isVerified so the badge gate can read the
                // real DB value. Previously omitted → defaulted to false by stripWithSchema
                // regardless of the actual DB value. Now selected so the gate can surface
                // true for entitled owners and force false for non-entitled owners.
                isVerified: true,
                averageRating: true,
                reviewsCount: true,
                // HOS-963: the `media` JSONB column was dropped in HOS-372 — `media`
                // is now a relation (`many(accommodationMedia)`), not a selectable
                // column, so `media: true` here silently selected nothing and every
                // similar-card served a placeholder. Photos are composed below from
                // the relational `accommodation_media` table instead; `videos` (a
                // real column, never migrated — see `accommodation.media-compose.ts`)
                // is selected so `composeAccommodationMedia` can fold it back in.
                videos: true,
                price: true,
                location: true,
                seo: true,
                extraInfo: true,
                destinationId: true,
                ownerId: true,
                createdAt: true,
                updatedAt: true,
                contactInfo: true,
                socialNetworks: true,
                // richDescription and its SPEC-212 i18n sibling intentionally excluded —
                // PREMIUM fields, not used in cards. Both listed explicitly even though
                // this is an inclusion-mode allowlist (so unlisted columns are never
                // selected anyway): an explicit opt-out for one and silence for the other
                // is the exact asymmetry that let the sibling go ungated everywhere else.
                richDescription: false,
                richDescriptionI18n: false,
                // Internal admin/audit columns excluded from public card payload
                adminInfo: false,
                deletedAt: false,
                deletedById: false,
                createdById: false,
                updatedById: false,
                lastWarnedAt: false,
                schedule: false,
                rating: false
            },
            with: {
                destination: {
                    columns: {
                        id: true,
                        name: true,
                        slug: true,
                        summary: true,
                        destinationType: true,
                        level: true,
                        path: true,
                        pathIds: true
                    }
                }
            },
            orderBy: desc(accommodations.averageRating),
            limit
        });

        // HOS-963: this route runs a raw relational query on `getDb()` (see the
        // @remarks above), so it never reaches `AccommodationService._afterSearch` —
        // the chokepoint that normally composes `media` from the relational
        // `accommodation_media` table (SPEC-204). Load the media rows for this page
        // in ONE batch query and compose them explicitly, the same way
        // `SocialPublicDataService.fetchAccommodations` does for its own raw-query
        // bypass (see `accommodation.media-read.ts` module doc, "Direct consumers").
        const mediaByAccommodationId = await accommodationMediaModel.findByAccommodations({
            accommodationIds: rows.map((row) => row.id),
            owner: 'listing'
        });

        // HOS-55: the unit summary of the complexes and hotels of this page, in one query.
        const complexIds = rows
            .filter((row) => (row.family ?? 'SINGLE') !== 'SINGLE')
            .map((row) => row.id);
        const unitSummaries =
            complexIds.length === 0
                ? new Map<string, ListingUnitSummary>()
                : await findUnitSummariesForPage({ accommodationIds: complexIds, params: {} });

        // Project the loaded `destination` relation as `cityDestination` to
        // match the public API response shape used by listByOwner / list.
        // The Web transform's `deriveCityFields()` reads `cityDestination`
        // (preferred) before falling back to legacy `destination`.
        //
        // Apply the owner-effective paid-field grants to each similar listing.
        const gatedRows = await projectPublicAccommodations({
            listings: rows as readonly (Record<string, unknown> & { destination?: unknown })[],
            onEffectiveSetFailure: () => ctx.header('Cache-Control', 'no-store')
        });
        const mappedRows = rows.map((row, index) => {
            const { destination, ...rest } = gatedRows[index] as Record<string, unknown> & {
                destination?: unknown;
                videos?: typeof row.videos;
            };
            // HOS-2191: videos come from the PROJECTED row, never from the raw
            // `row.videos`. The projection removes them for an owner without
            // `can_embed_video`; reading the raw column here put them back.
            const media = composeAccommodationMedia({
                rows: mediaByAccommodationId.get(row.id) ?? [],
                videos: rest.videos
            });
            // HOS-929: the public `isFeatured` is derived from `featuredByEntitlement`
            // (the only featuring source since HOS-1419); the raw column itself is
            // stripped by the public schema (never in its pick).
            const withMedia = { ...rest, media, isFeatured: resolvePublicIsFeatured(row) };
            const withUnits = {
                ...withMedia,
                ...buildUnitFields({ listing: row, summary: unitSummaries.get(row.id) })
            };
            return destination ? { ...withUnits, cityDestination: destination } : withUnits;
        });

        // The SPEC-291 isVerified owner-entitlement gate was removed with the
        // legacy billing system (HOS-1416); `isVerified` is emitted as stored.
        return mappedRows;
    },
    options: {
        customRateLimit: { requests: 200, windowMs: 60000 }
    }
});

/** The HOS-55 unit fields of one item. In a common listing they are undefined. */
function buildUnitFields({
    listing,
    summary
}: {
    readonly listing: {
        readonly family?: AccommodationFamily;
        readonly unitNoun?: UnitNoun | null;
    };
    readonly summary: ListingUnitSummary | undefined;
}): {
    family?: AccommodationFamily;
    unitNoun?: UnitNoun | null;
    unitCount?: number;
    unitGroupSummaries?: ListingUnitSummary['unitGroupSummaries'];
    matchedPlaces?: number;
} {
    const family = listing.family ?? 'SINGLE';
    if (family === 'SINGLE') return { family: undefined, unitNoun: undefined };
    return { family, unitNoun: listing.unitNoun ?? null, ...summary };
}
