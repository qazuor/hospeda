/**
 * GET /api/v1/public/venue-group-invites/:token (HOS-2277)
 *
 * What the invite page shows before anybody signs in: the group name, the venue,
 * the night, and whether the group is full. No counts and no names.
 *
 * ## One 404 for everything that is not joinable, except a closed link
 *
 * An unknown or malformed token, a reservation that is not confirmed and a night
 * already past all answer the same 404, so a token cannot be probed for what it
 * was. A link the organizer closed answers 410 `GROUP_CLOSED` (HOS-3194): the
 * token is a 128-bit secret, so only whoever holds the link learns it, and the
 * page can say the link is closed. The route reads no session and never the
 * owner's plan.
 *
 * ## Cache
 *
 * `Cache-Control: public, max-age=15`: short enough that a closed link or a full
 * group is seen within seconds, long enough to absorb a link shared in a chat
 * with many previews. Errors (the 404) are not cached by the error handler.
 *
 * @module routes/venue-reservation/public/groupInvite
 */

import { VenueGroupInviteViewSchema } from '@repo/schemas';
import { VenueGroupService } from '@repo/service-core';
import type { Context } from 'hono';
import { z } from 'zod';
import { unwrapReservationResult } from '../../../lib/venue-reservation-http';
import { createPublicRoute } from '../../../utils/route-factory';

let serviceInstance: VenueGroupService | undefined;

/**
 * The group service, built on first use. Not at import time: the route
 * aggregator is reached by every test, and building the service constructs its models.
 */
function service(): VenueGroupService {
    serviceInstance ??= new VenueGroupService();
    return serviceInstance;
}

/** Reads an invite. Exported standalone so the route test can call it directly. */
export async function handleGetVenueGroupInvite(ctx: Context, params: Record<string, unknown>) {
    const invite = unwrapReservationResult({
        result: await service().getInvite({ token: params.token as string })
    });
    ctx.header('Cache-Control', 'public, max-age=15');
    return invite;
}

/** GET /{token} */
export const publicGetVenueGroupInviteRoute = createPublicRoute({
    method: 'get',
    path: '/{token}',
    summary: 'Read a group reservation invite',
    description:
        'Answers { groupName, venueName, date, time, full } for an invite link. No counts and no names. An unknown or malformed link, a group that is not confirmed and a night already past all answer the same 404; a link the organizer closed answers 410 with reason GROUP_CLOSED.',
    tags: ['Venue Reservations'],
    // Not format-validated on purpose: a malformed token is the same 404 as an unknown one.
    requestParams: { token: z.string().min(1) },
    responseSchema: VenueGroupInviteViewSchema,
    handler: async (ctx: Context, params: Record<string, unknown>) =>
        handleGetVenueGroupInvite(ctx, params),
    options: { customRateLimit: { requests: 120, windowMs: 60_000 } }
});
