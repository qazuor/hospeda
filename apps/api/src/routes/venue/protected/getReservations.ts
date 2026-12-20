/**
 * GET /api/v1/protected/venues/:id/reservations?date=&status= (HOS-2275, T-4)
 *
 * The venue's panel for ONE service day, earliest arrival first, optionally
 * filtered by status. Each row carries what the guest typed (name, phone, note),
 * the short code and the internal no-show count of that guest at THIS venue. The
 * guest's email and account id are never selected (AC-17).
 *
 * ## Gating
 *
 * `READ_OWN` with the `read` intent: NO entitlement key. Spec 6.5 lists
 * `READ_OWN_COMMERCIAL` with the capability, but spec 6.4 also says the panel
 * "queda de solo lectura con las transiciones" after a downgrade, and a key-gated
 * read would hide every pending request the day the plan lapses. The stricter
 * reading was dropped on purpose; the route answers what the owner already holds,
 * as `getEvents.ts` does. A venue that is not the caller's answers 404.
 *
 * @module routes/venue/protected/getReservations
 */

import {
    VenueReservationDayListOutputSchema,
    VenueReservationListQuerySchema,
    VerticalEnum
} from '@repo/schemas';
import { VenueReservationService } from '@repo/service-core';
import type { Context } from 'hono';
import { z } from 'zod';
import { unwrapReservationResult } from '../../../lib/venue-reservation-http';
import { getActorFromContext } from '../../../utils/actor';
import { createProtectedRoute } from '../../../utils/route-factory';
import { RESERVATIONS_SECTION_ID } from './getReservationSettings';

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

/** Panel of one service day. Exported standalone so the route test can call it directly. */
export async function handleListVenueReservations(
    ctx: Context,
    params: Record<string, unknown>,
    query: Record<string, unknown>
) {
    return unwrapReservationResult({
        result: await service().listForDay({
            actor: getActorFromContext(ctx),
            venueId: params.id as string,
            query
        })
    });
}

/** GET /{id}/reservations */
export const protectedListVenueReservationsRoute = createProtectedRoute({
    method: 'get',
    emailUnverifiedOperation: 'READ_OWN',
    path: '/{id}/reservations',
    summary: 'List the reservations of one service day of a venue listing',
    description:
        'Returns the venue panel for one service date, earliest arrival first, optionally filtered by status. Each row carries the data the guest typed, the short code and the internal no-show count of that guest at this venue. Never the guest email or account id. Owner-only. Not gated on venue_reservations: after a downgrade the panel stays readable.',
    listingAccess: {
        vertical: VerticalEnum.VENUE,
        operation: 'READ_OWN',
        idParam: 'id',
        listingSection: { id: RESERVATIONS_SECTION_ID, intent: 'read' }
    },
    tags: ['Venue', 'Venue Reservations'],
    protectedTag: false,
    requestParams: { id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }) },
    requestQuery: VenueReservationListQuerySchema.shape,
    responseSchema: VenueReservationDayListOutputSchema,
    handler: async (
        ctx: Context,
        params: Record<string, unknown>,
        _body: Record<string, unknown>,
        query?: Record<string, unknown>
    ) => handleListVenueReservations(ctx, params, query ?? {}),
    options: { customRateLimit: { requests: 120, windowMs: 60_000 } }
});
