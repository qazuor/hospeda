/**
 * Public get owner promotion by ID endpoint
 * Returns a single owner promotion by its ID
 */
import {
    LifecycleStatusEnum,
    OwnerPromotionEntityTypeEnum,
    OwnerPromotionIdSchema,
    OwnerPromotionPublicSchema,
    ServiceErrorCode,
    TouristAudienceEnum
} from '@repo/schemas';
import { entityNotFoundError, OwnerPromotionService, ServiceError } from '@repo/service-core';
import type { Context } from 'hono';
import { getActorFromContext } from '../../../utils/actor';
import { apiLogger } from '../../../utils/logger';
import { createPublicRoute } from '../../../utils/route-factory';
import { resolveTouristAudienceScope } from '../audience-scope';
import { markPerActorResponse } from './promotion-visibility';

const ownerPromotionService = new OwnerPromotionService({ logger: apiLogger });

/** The one 404 every hidden or missing promotion answers (error contract: byte-identical). */
const notFound = () => entityNotFoundError({ entityName: OwnerPromotionService.ENTITY_NAME });

/**
 * GET /api/v1/public/owner-promotions/:id
 * Get owner promotion by ID - Public endpoint
 *
 * Two-part defense for GAP-005 / SPEC-063-gaps T-006:
 *   1. Excludes records whose `lifecycleState !== ACTIVE` so DRAFT/ARCHIVED
 *      promotions cannot be probed by UUID.
 *   2. Parses the returned row through `OwnerPromotionPublicSchema` to strip
 *      admin-only fields (`lifecycleState`, `ownerId`, `currentRedemptions`,
 *      audit columns). Partial close of the systemic issue tracked by SPEC-087.
 *   3. HOS-2590: a VIP-only promotion answers 404 NOT_FOUND (the same as an unknown
 *      id) unless the reader's TOURIST effective set grants `vip_promotions_access`.
 *   4. The answer varies per actor, so every response (404 included) is marked
 *      `private, no-store` before any lookup.
 */
export const publicGetOwnerPromotionByIdRoute = createPublicRoute({
    method: 'get',
    path: '/{id}',
    summary: 'Get owner promotion by ID',
    description: 'Retrieves an owner promotion by its ID',
    tags: ['Owner Promotions'],
    requestParams: { id: OwnerPromotionIdSchema },
    responseSchema: OwnerPromotionPublicSchema.nullable(),
    handler: async (ctx: Context, params: Record<string, unknown>) => {
        markPerActorResponse({ ctx });
        const actor = getActorFromContext(ctx);
        const result = await ownerPromotionService.getById(actor, params.id as string);

        // HOS-1897: the service denies non-ACTIVE promotions to actors that are not
        // staff/owner with FORBIDDEN. On the public tier that must be indistinguishable
        // from an unknown id (404, never 403), or UUIDs of DRAFT promotions can be probed.
        if (result.error?.code === ServiceErrorCode.FORBIDDEN) {
            throw notFound();
        }

        if (result.error) {
            throw new ServiceError(result.error.code, result.error.message);
        }

        // Gate: only ACTIVE, non-deleted records are visible on the public tier.
        // - lifecycleState !== ACTIVE  → DRAFT/ARCHIVED promos must not be probed by UUID.
        // - deletedAt != null          → soft-deleted promos must not remain fetchable
        //   even when their lifecycleState is still ACTIVE (SPEC-285 FIX 2).
        // - entityType = venue/experience → HOS-2270, HOS-2705: published by the listing's own
        //   route (HOS-2271), never by this accommodation endpoint.
        const row = result.data as
            | {
                  lifecycleState?: string;
                  deletedAt?: unknown;
                  entityType?: string;
                  touristAudience?: string;
              }
            | null
            | undefined;
        if (!row || row.lifecycleState !== LifecycleStatusEnum.ACTIVE || row.deletedAt != null) {
            return null;
        }
        if (
            row.entityType === OwnerPromotionEntityTypeEnum.VENUE ||
            row.entityType === OwnerPromotionEntityTypeEnum.EXPERIENCE
        ) {
            return null;
        }
        if (row.touristAudience !== TouristAudienceEnum.PLUS) {
            const audienceScope = await resolveTouristAudienceScope({ actor });
            if (!audienceScope.includes(row.touristAudience as TouristAudienceEnum)) {
                // Same answer as an unknown id (error contract: a hidden resource is 404).
                throw notFound();
            }
        }

        // Strip admin-only fields before the response leaves the public tier.
        return OwnerPromotionPublicSchema.parse(row);
    },
    options: {}
});
