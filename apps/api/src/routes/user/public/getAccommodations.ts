/**
 * Public endpoint: list accommodations by owner (user)
 *
 * GET /api/v1/public/users/:id/accommodations
 *
 * Returns a paginated list of ACTIVE, non-deleted accommodations
 * owned by the given user. The `ownerId` filter is injected
 * server-side from the path param — clients cannot override it.
 *
 * A non-existent user ID returns an empty list (HTTP 200) rather than
 * 404 to avoid user-enumeration. This matches the spec acceptance criteria.
 *
 * SPEC-187 / SPEC-212: `richDescription` AND its i18n sibling
 * `richDescriptionI18n` are stripped from every item before the response is
 * sent. This is a card-listing endpoint that never renders rich text; both
 * fields must be absent regardless of the owner's plan. Stripping at the DATA
 * level is fail-closed and independent of any schema change.
 */
import { AccommodationPublicListItemSchema } from '@repo/schemas';
import { AccommodationService } from '@repo/service-core';
import type { Context } from 'hono';
import { z } from 'zod';

import { buildUnitFields, readUnitSummaries } from '../../../utils/accommodation-unit-fields';
import { createGuestActor } from '../../../utils/actor';
import { apiLogger } from '../../../utils/logger';
import { extractPaginationParams, getPaginationResponse } from '../../../utils/pagination';
import { projectPublicAccommodations } from '../../../utils/public-accommodation-projection';
import { createPublicListRoute } from '../../../utils/route-factory';

const accommodationService = new AccommodationService({ logger: apiLogger });

/**
 * GET /api/v1/public/users/{id}/accommodations
 * List accommodations by owner - Public endpoint
 *
 * Visibility rules (enforced server-side, not exposed to clients):
 * - Only `publicationStatus = PUBLISHED` accommodations are returned.
 * - Soft-deleted records are excluded automatically by the service/model layer.
 * - The `ownerId` is taken from the URL path; client cannot override it.
 *
 * Non-existent user → empty paginated list (HTTP 200, NOT 404).
 */
export const publicGetUserAccommodationsRoute = createPublicListRoute({
    method: 'get',
    path: '/{id}/accommodations',
    summary: 'List accommodations by owner',
    description:
        "Returns a paginated list of the owner's active accommodations. " +
        'Non-existent user ID returns an empty list rather than 404.',
    tags: ['Users', 'Accommodations'],
    requestParams: {
        id: z.string().uuid()
    },
    responseSchema: AccommodationPublicListItemSchema,
    handler: async (ctx: Context, params: Record<string, unknown>, _body, query) => {
        const ownerId = params.id as string;
        const { page, pageSize } = extractPaginationParams(query ?? {});

        // HOS-352: resolve visibility against a GUEST actor, never the caller.
        //
        // `_executeSearch` derives `publishedOnly` from the actor (off when
        // `ownerId === actor.id`; before V6.9b the old flags were also off for a
        // VIP/staff entitlement), so the OWNER viewing their own public profile
        // received unpublished rows an anonymous visitor must never see. `applyAccommodationLocationPrivacyList`
        // (called from `_afterSearch`) reads the same real actor to decide whether to
        // reveal the EXACT street address, so the owner's own request also carried
        // their unobfuscated coordinates instead of the salted approximate location.
        //
        // `/api/v1/public/users` is in `PRIVATE_CACHE_ENDPOINTS` and its cache key
        // never reads the session COOKIE (only the `Authorization` header, which
        // browsers don't send), so a browser-authenticated owner collides with every
        // anonymous visitor in the same `:anonymous` cache slot for the endpoint's
        // TTL — their widened, address-carrying response would then be replayed to
        // all of them. Same shape as HOS-353's fix to `accommodation/public/list.ts`.
        const result = await accommodationService.search(createGuestActor(), {
            ownerId,
            page,
            pageSize,
            // Only surface PUBLISHED accommodations: the service enforces
            // `publicationStatus` for a guest actor.
            // Soft-deleted records are excluded by the base model (deletedAt IS NULL).
            featuredFirst: true
        });

        if (result.error) {
            // Surface DB / permission errors but not "no rows" — that is a valid
            // empty result and must return HTTP 200 with an empty items array.
            apiLogger.warn(
                `publicGetUserAccommodationsRoute: service error for ownerId=${ownerId}: ${result.error.message}`
            );
            return {
                items: [],
                pagination: getPaginationResponse(0, { page, pageSize })
            };
        }

        // Apply the owner-effective paid-field grants to the returned page.
        const rawItems = result.data?.items ?? [];
        const gatedItems = await projectPublicAccommodations({
            listings: rawItems,
            onEffectiveSetFailure: () => ctx.header('Cache-Control', 'no-store')
        });

        // HOS-55: the unit summary of the complexes and hotels of this page, in one query.
        // None when the page has only common listings.
        const unitSummaries = await readUnitSummaries({ listings: rawItems, params: {} });
        const items = rawItems.map((listing, index) => ({
            ...gatedItems[index],
            ...buildUnitFields({ listing, summary: unitSummaries.get(listing.id) })
        }));

        return {
            items,
            pagination: getPaginationResponse(result.data?.total ?? 0, { page, pageSize })
        };
    },
    options: {
        customRateLimit: { requests: 100, windowMs: 60000 }
    }
});
