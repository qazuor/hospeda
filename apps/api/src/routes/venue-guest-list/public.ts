/**
 * Public status of a venue event guest list (HOS-2274).
 *
 * Session-blind and cache-friendly: it never reads the actor and never returns a
 * count, only `open`, `full` and the closing instant, so the public event page
 * stays static and the sign-up island asks for it on its own.
 *
 * @module routes/venue-guest-list/public
 */
import {
    VenueGuestListDateQuerySchema,
    VenueGuestListEventParamsSchema,
    VenueGuestListPublicStatusSchema
} from '@repo/schemas';
import type { Context } from 'hono';
import { createPublicRoute } from '../../utils/route-factory';
import {
    unwrapGuestListResult,
    venueGuestListService
} from '../../utils/venue-guest-list/guest-list-service';

/** Seconds the public status may be cached by browsers and the edge. */
export const GUEST_LIST_STATUS_CACHE_SECONDS = 15;

/** GET /{id}/events/{eventId}/guest-list-status?date= */
export const publicGetVenueGuestListStatusRoute = createPublicRoute({
    method: 'get',
    path: '/{id}/events/{eventId}/guest-list-status',
    summary: 'Public status of the guest list of a venue event',
    description:
        'Whether the list is open or full for one date and when it closes. 404 when the event has no list. Never returns counts. Short Cache-Control; carries no session data.',
    tags: ['Venue', 'Venue Guest List'],
    requestParams: VenueGuestListEventParamsSchema.shape,
    requestQuery: VenueGuestListDateQuerySchema.shape,
    responseSchema: VenueGuestListPublicStatusSchema,
    handler: async (
        ctx: Context,
        params: Record<string, unknown>,
        _body: Record<string, unknown>,
        query?: Record<string, unknown>
    ) => {
        const status = unwrapGuestListResult(
            await venueGuestListService.publicStatus({
                venueId: params.id as string,
                eventId: params.eventId as string,
                date: String(query?.date ?? '')
            })
        );
        ctx.header(
            'Cache-Control',
            `public, max-age=${GUEST_LIST_STATUS_CACHE_SECONDS}, s-maxage=${GUEST_LIST_STATUS_CACHE_SECONDS}`
        );
        return status;
    }
});
