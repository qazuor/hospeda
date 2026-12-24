/**
 * POST /api/v1/protected/venues/:id/events/:eventId/suspend
 *
 * Suspends the NEXT date of one event of the venue's agenda (HOS-2269, spec 6.2).
 * The event stays in the agenda and shows as "Suspendido" until that date; a
 * weekly event comes back by itself the following week. Subscribers get one
 * notice after the 15 minute silence window.
 *
 * ## What it answers, and in what order (error contract)
 *
 * 1. 401: no session (`createProtectedRoute`).
 * 2. 403: `listingAccess`, same section and gate as the agenda write
 *    (`manage_venue_events`, intent `write`).
 * 3. 400: a malformed id (`requestParams`).
 * 4. 404: the event is not of this venue; never 403, which would confirm it
 *    exists elsewhere.
 * 5. 409 `ALREADY_EXISTS` (reason `ALREADY_SUSPENDED`): that date is suspended.
 * 6. 422 `VALIDATION_ERROR` (reason `NO_NEXT_OCCURRENCE`): a `once` event whose
 *    date has passed.
 *
 * @module routes/venue/protected/suspendEvent
 */
import { VerticalEnum } from '@repo/schemas';
import { suspendVenueEvent, VenueService } from '@repo/service-core';
import type { Context } from 'hono';
import { z } from 'zod';

import { getActorFromContext } from '../../../utils/actor';
import { apiLogger } from '../../../utils/logger';
import { createProtectedRoute } from '../../../utils/route-factory';
import {
    toVenueEventSuspensionResponse,
    VenueEventSuspensionResponseSchema
} from './eventSuspension.shared';

const venueService = new VenueService({ logger: apiLogger });

/** Suspends the event. Exported standalone so the route test can call it directly. */
export async function handleSuspendVenueEvent(ctx: Context, params: Record<string, unknown>) {
    const actor = getActorFromContext(ctx);
    // TYPE-WORKAROUND: access protected `model` via cast to avoid `any`, the
    // same accessor the agenda routes use.
    const model = (venueService as unknown as { model: Parameters<typeof suspendVenueEvent>[0] })
        .model;
    const result = await suspendVenueEvent(model, actor, {
        venueId: params.id as string,
        eventId: params.eventId as string
    });
    return toVenueEventSuspensionResponse({ result, ctx });
}

export const protectedSuspendVenueEventRoute = createProtectedRoute({
    method: 'post',
    actAs: 'ALLOW',
    path: '/{id}/events/{eventId}/suspend',
    summary: 'Suspend the next date of a venue event',
    description:
        'Marks the next occurrence of the event as suspended. A weekly event comes back by itself the following week; to cut the whole series, park the event instead. The people who asked to be notified about the event get one email. Owner-only, and requires the manage_venue_events entitlement.',
    listingAccess: {
        vertical: VerticalEnum.VENUE,
        operation: 'EDIT',
        idParam: 'id',
        listingSection: { id: 'venueEvents', intent: 'write' }
    },
    tags: ['Venue', 'Venue Events'],
    protectedTag: false,
    requestParams: {
        id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }),
        eventId: z.string().uuid({ message: 'zodError.common.id.invalidUuid' })
    },
    responseSchema: VenueEventSuspensionResponseSchema,
    successStatusCode: 200,
    handler: async (ctx: Context, params: Record<string, unknown>) =>
        handleSuspendVenueEvent(ctx, params)
});
