/**
 * DELETE /api/v1/protected/accommodations/:id/occupancy/:date
 *
 * Owner self-service: unblock a single day (HOS-43 Phase 1, spec section 6).
 *
 * No declarative `ownership:` config — MANAGE permission + ownership are
 * enforced inside `removeOccupancy`. Only removes a `source=MANUAL` row; a
 * sync-sourced row for the same date is untouched. Calendar operations run without the former
 * `can_use_calendar` on the listing owner through listing access.
 * The listing access resolver requires the route capability on the owner.
 */

import { AccommodationIdSchema, OccupancyDateSchema, VerticalEnum } from '@repo/schemas';
import { removeOccupancy } from '@repo/service-core';
import type { Context } from 'hono';
import { z } from 'zod';

import { getActorFromContext } from '../../../utils/actor';
import { createProtectedRoute } from '../../../utils/route-factory';

const RemoveOccupancyResponseSchema = z.object({ deleted: z.boolean() });

/**
 * DELETE /api/v1/protected/accommodations/:id/occupancy/:date
 *
 * `deleted: false` (not a 404) when no MANUAL row existed for the date — a
 * no-op unblock of an already-free (or sync-only-occupied) day is not an error.
 */
export const protectedRemoveOccupancyRoute = createProtectedRoute({
    method: 'delete',
    actAs: 'ALLOW',
    path: '/{id}/occupancy/{date}',
    listingAccess: {
        vertical: VerticalEnum.ACCOMMODATION,
        operation: 'EDIT',
        listingSection: { id: 'calendar', intent: 'write' },
        idParam: 'id'
    },
    summary: 'Unblock a single day on the occupancy calendar (owner)',
    description:
        'Deletes the source=MANUAL occupancy row for a single date, if any. A ' +
        'sync-sourced row (Phase 2/3) for the same date is left untouched. Requires ' +
        'ACCOMMODATION_OCCUPANCY_MANAGE, ownership, and a live CAN_USE_CALENDAR ' +
        "entitlement on the accommodation owner's plan. " +
        'Answers 422 UNIT_REQUIRED in a listing with several units.',
    tags: ['Accommodations'],
    requestParams: {
        id: AccommodationIdSchema,
        date: OccupancyDateSchema
    },
    responseSchema: RemoveOccupancyResponseSchema,
    handler: async (ctx: Context, params: Record<string, unknown>) => {
        const actor = getActorFromContext(ctx);
        const accommodationId = params.id as string;
        const date = params.date as string;

        return await removeOccupancy({ actor, accommodationId, date });
    }
});
