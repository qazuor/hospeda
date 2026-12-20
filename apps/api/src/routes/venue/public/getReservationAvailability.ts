/**
 * GET /api/v1/public/venues/:id/reservation-availability?date=&partySize= (HOS-2275, T-5)
 *
 * Answers one question: does a party of N fit that night. The body is
 * `{ date, available }` and NOTHING else (AC-15): no headcount, no capacity, and
 * no reason.
 *
 * ## One answer for every "no"
 *
 * `available: false` covers a venue that is unpublished or unknown to the
 * reservations feature, one that paused them, a date outside the booking window,
 * a party larger than the capacity, a night that is full AND an owner whose plan
 * does not grant `venue_reservations`. The public, cacheable page must never
 * reveal an owner's plan (DEC-FAC-072, the HOS-1792 rule), so the plan lookup is
 * folded into the same boolean. Reading the owner's effective set FAILS CLOSED:
 * a billing outage answers `available: false`, never a leak and never a 5xx.
 *
 * A venue that does not exist (or is not published) is the one 404.
 *
 * The answer is live, so it is `no-store`.
 *
 * @module routes/venue/public/getReservationAvailability
 */

import {
    EntitlementKeyEnum,
    VenueReservationAvailabilityQuerySchema,
    VenueReservationAvailabilitySchema,
    VerticalEnum
} from '@repo/schemas';
import { VenueReservationService } from '@repo/service-core';
import type { Context } from 'hono';
import { z } from 'zod';
import { unwrapReservationResult } from '../../../lib/venue-reservation-http';
import { readEffectiveKeys } from '../../../utils/listing-access/user-gate';
import { createPublicRoute } from '../../../utils/route-factory';

let serviceInstance: VenueReservationService | undefined;

/**
 * The reservation service, built on first use. Not at import time: this module is
 * reached through the venue route aggregator by every venue test, and building the
 * service constructs its models.
 */
function service(): VenueReservationService {
    serviceInstance ??= new VenueReservationService();
    return serviceInstance;
}

/** Reads the availability. Exported standalone so the route test can call it directly. */
export async function handleGetVenueReservationAvailability(
    ctx: Context,
    params: Record<string, unknown>,
    query: Record<string, unknown>
) {
    ctx.header('Cache-Control', 'no-store');
    const parsed = VenueReservationAvailabilityQuerySchema.parse(query);
    return unwrapReservationResult({
        result: await service().availability({
            venueId: params.venueId as string,
            date: parsed.date,
            partySize: parsed.partySize,
            isOwnerEntitled: async ({ ownerId }) => {
                const keys = await readEffectiveKeys({
                    userId: ownerId,
                    vertical: VerticalEnum.VENUE,
                    keys: [EntitlementKeyEnum.VENUE_RESERVATIONS]
                });
                return keys[EntitlementKeyEnum.VENUE_RESERVATIONS] === true;
            }
        })
    });
}

/** GET /{venueId}/reservation-availability */
export const publicGetVenueReservationAvailabilityRoute = createPublicRoute({
    method: 'get',
    path: '/{venueId}/reservation-availability',
    summary: 'Whether a party fits a night at a venue',
    description:
        'Answers { date, available } for a service date and a party size. It never exposes a headcount, the capacity or the reason of a "no": a paused venue, a date out of range, a full night and a plan without reservations all answer available false. A venue that is not published answers 404.',
    tags: ['Venue', 'Venue Reservations'],
    requestParams: { venueId: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }) },
    requestQuery: {
        date: VenueReservationAvailabilityQuerySchema.shape.date,
        partySize: VenueReservationAvailabilityQuerySchema.shape.partySize
    },
    responseSchema: VenueReservationAvailabilitySchema,
    handler: async (
        ctx: Context,
        params: Record<string, unknown>,
        _body: Record<string, unknown>,
        query?: Record<string, unknown>
    ) => handleGetVenueReservationAvailability(ctx, params, query ?? {}),
    options: { customRateLimit: { requests: 120, windowMs: 60_000 } }
});
