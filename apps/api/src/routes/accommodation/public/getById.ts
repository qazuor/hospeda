/**
 * Public get accommodation by ID endpoint
 * Returns a single accommodation by its ID.
 *
 * SPEC-187: richDescription is a premium field gated per-owner by the entitlement
 * system. This detail endpoint resolves the owner's entitlements after fetching
 * the accommodation and feeds them into filterAccommodationByEntitlements, which
 * omits richDescription when the owner lacks CAN_USE_RICH_DESCRIPTION. This
 * mirrors the pattern used by the getBySlug route (fail-closed: no ownerId →
 * empty entitlements → field omitted).
 */
import { AccommodationIdSchema, AccommodationPublicSchema } from '@repo/schemas';
import { AccommodationService, ServiceError } from '@repo/service-core';
import type { Context } from 'hono';

import { resolvePublicIsFeatured } from '../../../utils/accommodation-featured';
import { resolvePublicHostedVideo } from '../../../utils/accommodation-video/public-hosted-video';
import { createGuestActor } from '../../../utils/actor';
import { apiLogger } from '../../../utils/logger';
import { projectPublicAccommodations } from '../../../utils/public-accommodation-projection';
import { createPublicRoute } from '../../../utils/route-factory';

const accommodationService = new AccommodationService({ logger: apiLogger });

/**
 * GET /api/v1/public/accommodations/:id
 * Get accommodation by ID - Public endpoint
 *
 * Applies owner-entitlement gating for richDescription (SPEC-187): resolves the
 * owning host's entitlements and passes them to filterAccommodationByEntitlements,
 * which omits richDescription when the owner lacks the CAN_USE_RICH_DESCRIPTION
 * entitlement. Fail-closed: if ownerId is absent, the empty entitlement set causes
 * the field to be omitted.
 */
export const publicGetAccommodationByIdRoute = createPublicRoute({
    method: 'get',
    path: '/{id}',
    summary: 'Get accommodation by ID',
    description: 'Retrieves an accommodation by its ID',
    tags: ['Accommodations'],
    requestParams: {
        id: AccommodationIdSchema
    },
    responseSchema: AccommodationPublicSchema.nullable(),
    handler: async (ctx: Context, params: Record<string, unknown>) => {
        // HOS-353: resolve visibility against a GUEST actor, never the caller.
        //
        // `checkCanView` consults the reader through four mechanisms — `isOwner`,
        // ACCOMMODATION_VIEW_ALL, ACCOMMODATION_VIEW_PRIVATE and the VIP entitlement —
        // across the publication-state branch (V6.9b; before, the old lifecycle,
        // owner-suspended, plan-restricted and visibility branches). So the same `:id` answers 200 for an owner/staff/VIP and 404/403
        // for everyone else. This route sits under a PUBLIC_CACHE_ENDPOINTS
        // prefix whose key carries no actor, and 200s are cacheable — so an owner
        // opening their own DRAFT listing parks that 200 in the slot every anonymous
        // visitor reads. `checkCanView` itself is correct and unchanged; it is the
        // shared-cached CALLER that must not hand it a privileged reader.
        //
        // A privileged reader who needs the hidden rows uses the protected or admin
        // tier, which is not shared-cached.
        const result = await accommodationService.getById(createGuestActor(), params.id as string);

        if (result.error) {
            throw new ServiceError(result.error.code, result.error.message);
        }

        if (!result.data) {
            return null;
        }

        // HOS-929: the public `isFeatured` is derived from `featuredByEntitlement`
        // (the only featuring source since HOS-1419); the raw column itself is
        // stripped by the public schema (never in its pick).
        const accommodation = {
            ...result.data,
            isFeatured: resolvePublicIsFeatured(result.data)
        };

        const [gated] = await projectPublicAccommodations({
            listings: [accommodation],
            onEffectiveSetFailure: () => ctx.header('Cache-Control', 'no-store')
        });
        const gatedAccommodation = gated as typeof accommodation;
        // HOS-2033: the own MP4, owner-gated and approval-gated, never viewer-derived.
        const hostedVideo = await resolvePublicHostedVideo({
            accommodationId: gatedAccommodation.id,
            ownerId: gatedAccommodation.ownerId
        });
        return hostedVideo ? { ...gatedAccommodation, hostedVideo } : gatedAccommodation;
    },
    options: {
        customRateLimit: { requests: 100, windowMs: 60000 }
    }
});
