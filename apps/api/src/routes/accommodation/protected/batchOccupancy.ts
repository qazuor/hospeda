/**
 * PATCH /api/v1/protected/accommodations/:id/occupancy/batch
 *
 * Owner self-service: batch block/unblock a set of days (HOS-43 Phase 1,
 * spec section 6).
 *
 * `accommodationId` is derived from the URL path, never trusted from the
 * request body — same rationale as `addOccupancy.ts`.
 *
 * No declarative `ownership:` config — MANAGE permission + ownership are
 * enforced inside `batchToggleOccupancy`. Calendar operations run without the former
 * `can_use_calendar` on the listing owner through listing access.
 * The listing access resolver requires the route capability on the owner.
 */

import {
    AccommodationIdSchema,
    AccommodationOccupancyBatchInputSchema,
    type OccupancySourceEnum,
    OwnerAccommodationOccupancySchema,
    VerticalEnum
} from '@repo/schemas';
import { batchToggleOccupancy } from '@repo/service-core';
import type { Context } from 'hono';
import { z } from 'zod';

import { getActorFromContext } from '../../../utils/actor';
import { createProtectedRoute } from '../../../utils/route-factory';

const BatchOccupancyResponseSchema = z.object({
    occupancy: z.array(OwnerAccommodationOccupancySchema)
});

/**
 * PATCH /api/v1/protected/accommodations/:id/occupancy/batch
 *
 * `isBlocked: true` idempotently upserts MANUAL rows for every date;
 * `isBlocked: false` deletes only the MANUAL rows, or the origins named in
 * `sources` (synced ones only once their calendar is disconnected). Returns the post-operation state for exactly
 * the requested dates.
 */
export const protectedBatchOccupancyRoute = createProtectedRoute({
    method: 'patch',
    actAs: 'ALLOW',
    path: '/{id}/occupancy/batch',
    listingAccess: {
        vertical: VerticalEnum.ACCOMMODATION,
        operation: 'EDIT',
        listingSection: { id: 'calendar', intent: 'write' },
        idParam: 'id'
    },
    summary: 'Batch block/unblock days on the occupancy calendar (owner)',
    description:
        'Toggles a set of dates blocked/unblocked. isBlocked=true idempotently upserts ' +
        'source=MANUAL rows; isBlocked=false deletes the MANUAL rows, or the origins ' +
        'named in sources (synced ones only once their calendar is disconnected). ' +
        'Requires ACCOMMODATION_OCCUPANCY_MANAGE, ownership, and a live CAN_USE_CALENDAR ' +
        "entitlement on the accommodation owner's plan.",
    tags: ['Accommodations'],
    requestParams: {
        id: AccommodationIdSchema
    },
    requestBody: AccommodationOccupancyBatchInputSchema,
    responseSchema: BatchOccupancyResponseSchema,
    handler: async (
        ctx: Context,
        params: Record<string, unknown>,
        body: Record<string, unknown>
    ) => {
        const actor = getActorFromContext(ctx);
        const accommodationId = params.id as string;
        const { dates, isBlocked, note, sources } = body as {
            dates: string[];
            isBlocked: boolean;
            note?: string | null;
            sources?: OccupancySourceEnum[];
        };

        const occupancy = await batchToggleOccupancy({
            actor,
            input: { accommodationId, dates, isBlocked, note, sources }
        });

        return { occupancy };
    }
});
