/**
 * POST /api/v1/protected/venues/:id/events/:eventId/resume
 *
 * Lifts the suspension of one event of the venue's agenda (HOS-2269, spec 6.2).
 * Subscribers get one notice after the 15 minute silence window; suspending and
 * resuming inside that window sends nothing.
 *
 * Errors follow the order of `suspendEvent.ts`: 401, 403, 400, 404 (an event of
 * another venue, never 403), then 409 `ALREADY_EXISTS` (reason `NOT_SUSPENDED`).
 *
 * @module routes/venue/protected/resumeEvent
 */
import { VerticalEnum } from '@repo/schemas';
import { resumeVenueEvent, VenueService } from '@repo/service-core';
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

/** Resumes the event. Exported standalone so the route test can call it directly. */
export async function handleResumeVenueEvent(ctx: Context, params: Record<string, unknown>) {
    const actor = getActorFromContext(ctx);
    // TYPE-WORKAROUND: access protected `model` via cast to avoid `any`.
    const model = (venueService as unknown as { model: Parameters<typeof resumeVenueEvent>[0] })
        .model;
    const result = await resumeVenueEvent(model, actor, {
        venueId: params.id as string,
        eventId: params.eventId as string
    });
    return toVenueEventSuspensionResponse({ result, ctx });
}

export const protectedResumeVenueEventRoute = createProtectedRoute({
    method: 'post',
    actAs: 'ALLOW',
    path: '/{id}/events/{eventId}/resume',
    summary: 'Resume a suspended venue event',
    description:
        'Lifts the suspension of the event. The people who asked to be notified about the event get one email. Owner-only, and requires the manage_venue_events entitlement.',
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
        handleResumeVenueEvent(ctx, params)
});
