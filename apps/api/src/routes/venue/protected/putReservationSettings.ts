/**
 * PUT /api/v1/protected/venues/:id/reservation-settings (HOS-2275, T-4)
 *
 * Sets the venue's nightly capacity (1 to 5000 people), whether reservations
 * are on and, optionally, whether the venue accepts named groups (`allowsGroups`,
 * HOS-2277). Creates the setting on first use.
 *
 * ## Gating (spec 6.4)
 *
 * `EDIT` with the `write` intent of the `reservations` section: the section's own
 * entitlement key (`venue_reservations`) is required, so a plan without it
 * answers 403 `ENTITLEMENT_REQUIRED` (AC-2). After a downgrade the capacity
 * cannot be edited. A listing that is not the caller's answers 404 (the pipeline
 * decides it, and the service checks ownership again).
 *
 * `allowsGroups: true` additionally needs the owner's `venue_group_reservations`
 * key: the route's section gate is `reservations`, so the extra check is the
 * service's, through the `isOwnerGroupEntitled` callback (403 `ENTITLEMENT_REQUIRED`).
 * `false` is always allowed.
 *
 * @module routes/venue/protected/putReservationSettings
 */

import {
    VenueReservationSettingsBodySchema,
    VenueReservationSettingsOutputSchema,
    VerticalEnum
} from '@repo/schemas';
import { VenueReservationService } from '@repo/service-core';
import type { Context } from 'hono';
import { z } from 'zod';
import { unwrapReservationResult } from '../../../lib/venue-reservation-http';
import { getActorFromContext } from '../../../utils/actor';
import { createProtectedRoute } from '../../../utils/route-factory';
import { isOwnerGroupEntitled } from '../../../utils/venue-group-entitlement';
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

/** Writes the settings. Exported standalone so the route test can call it directly. */
export async function handlePutReservationSettings(
    ctx: Context,
    params: Record<string, unknown>,
    body: Record<string, unknown>
) {
    const data = unwrapReservationResult({
        result: await service().configureCapacity({
            actor: getActorFromContext(ctx),
            venueId: params.id as string,
            input: body,
            // Turning `allowsGroups` ON needs the group key (HOS-2277); OFF never asks.
            isOwnerGroupEntitled
        })
    });
    return { settings: data };
}

/** PUT /{id}/reservation-settings */
export const protectedPutVenueReservationSettingsRoute = createProtectedRoute({
    method: 'put',
    actAs: 'ALLOW',
    path: '/{id}/reservation-settings',
    summary: 'Set the reservation settings of a venue listing',
    description:
        'Sets the nightly capacity (1 to 5000 people), whether reservations are on and, optionally, allowsGroups. Owner-only. Requires the venue_reservations entitlement: a plan without it answers 403 ENTITLEMENT_REQUIRED. allowsGroups true also requires the venue_group_reservations entitlement (403 ENTITLEMENT_REQUIRED); false is always allowed. Lowering the capacity never touches reservations that already exist.',
    listingAccess: {
        vertical: VerticalEnum.VENUE,
        operation: 'EDIT',
        idParam: 'id',
        listingSection: { id: RESERVATIONS_SECTION_ID, intent: 'write' }
    },
    tags: ['Venue', 'Venue Reservations'],
    protectedTag: false,
    requestParams: { id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }) },
    requestBody: VenueReservationSettingsBodySchema,
    responseSchema: VenueReservationSettingsOutputSchema,
    handler: async (ctx: Context, params: Record<string, unknown>, body: Record<string, unknown>) =>
        handlePutReservationSettings(ctx, params, body),
    options: { customRateLimit: { requests: 30, windowMs: 60_000 } }
});
