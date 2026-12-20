/**
 * GET /api/v1/protected/venues/:id/reservation-settings (HOS-2275, T-4)
 *
 * The venue's nightly capacity (people per night, one integer) and the switch
 * that pauses reservations, as the owner reads them. `settings` is `null` while
 * the venue never configured them.
 *
 * ## Gating (spec 6.4)
 *
 * `READ_OWN` with the `read` intent of the `reservations` section: NO entitlement
 * key. An owner whose plan lapsed still sees what they configured, the same
 * position `getEvents.ts` takes; only writing the capacity (the PUT sibling) is
 * a paid capability. A listing that is not the caller's answers 404.
 *
 * @module routes/venue/protected/getReservationSettings
 */

import { VenueReservationSettingsOutputSchema, VerticalEnum } from '@repo/schemas';
import { VenueReservationService } from '@repo/service-core';
import type { Context } from 'hono';
import { z } from 'zod';
import { unwrapReservationResult } from '../../../lib/venue-reservation-http';
import { getActorFromContext } from '../../../utils/actor';
import { createProtectedRoute } from '../../../utils/route-factory';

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

/** The catalog section every reservation route declares. */
export const RESERVATIONS_SECTION_ID = 'reservations';

/** Reads the settings. Exported standalone so the route test can call it directly. */
export async function handleGetReservationSettings(ctx: Context, params: Record<string, unknown>) {
    const data = unwrapReservationResult({
        result: await service().getSettings({
            actor: getActorFromContext(ctx),
            venueId: params.id as string
        })
    });
    return { settings: data };
}

/** GET /{id}/reservation-settings */
export const protectedGetVenueReservationSettingsRoute = createProtectedRoute({
    method: 'get',
    emailUnverifiedOperation: 'READ_OWN',
    path: '/{id}/reservation-settings',
    summary: 'Read the reservation settings of a venue listing',
    description:
        'Returns the nightly capacity and whether reservations are switched on, or null while the venue never configured them. Owner-only. Not gated on venue_reservations: an owner whose plan lapsed still sees what they configured.',
    listingAccess: {
        vertical: VerticalEnum.VENUE,
        operation: 'READ_OWN',
        idParam: 'id',
        listingSection: { id: RESERVATIONS_SECTION_ID, intent: 'read' }
    },
    tags: ['Venue', 'Venue Reservations'],
    protectedTag: false,
    requestParams: { id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }) },
    responseSchema: VenueReservationSettingsOutputSchema,
    handler: async (ctx: Context, params: Record<string, unknown>) =>
        handleGetReservationSettings(ctx, params),
    options: { customRateLimit: { requests: 60, windowMs: 60_000 } }
});
