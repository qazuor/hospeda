/**
 * The guest's side of venue reservations (HOS-2275, T-5).
 *
 * ```
 * POST /api/v1/protected/venue-reservations                    request one
 * GET  /api/v1/protected/me/venue-reservations                 my reservations
 * POST /api/v1/protected/me/venue-reservations/:id/cancel      cancel mine
 * ```
 *
 * ## Authentication and the verified email
 *
 * No route here declares `emailUnverifiedOperation`, so the authorization
 * middleware answers 401 without a session and 403 `EMAIL_NOT_VERIFIED` with an
 * unverified email (AC-10) before the handler runs. That is the default every
 * protected route has; nothing new was invented. The service checks the flag
 * again on `request`, as the second line.
 *
 * ## Authorization by row
 *
 * These routes declare no permission: a guest acts on their own rows. The
 * service filters by the actor's id, so a reservation that is not the caller's
 * answers 404, never 403 (AC-9).
 *
 * @module routes/venue-reservation/protected/guest
 */

import {
    EntitlementKeyEnum,
    VenueReservationGuestListOutputSchema,
    VenueReservationGuestOutputSchema,
    VenueReservationRequestBodySchema,
    VerticalEnum
} from '@repo/schemas';
import { VenueReservationService } from '@repo/service-core';
import type { Context } from 'hono';
import { z } from 'zod';
import { unwrapReservationResult } from '../../../lib/venue-reservation-http';
import {
    notifyGroupCancelled,
    notifyReservationCancelledByGuest,
    notifyReservationRequested
} from '../../../lib/venue-reservation-notifications';
import { venueReservationRequestRateLimit } from '../../../middlewares/venue-reservation-rate-limits';
import { getActorFromContext } from '../../../utils/actor';
import { readEffectiveKeys } from '../../../utils/listing-access/user-gate';
import { createProtectedRoute } from '../../../utils/route-factory';
import { isOwnerGroupEntitled } from '../../../utils/venue-group-entitlement';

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

/** Requests a reservation. Exported standalone so the route test can call it directly. */
export async function handleRequestVenueReservation(ctx: Context, body: Record<string, unknown>) {
    const result = unwrapReservationResult({
        result: await service().request({
            actor: getActorFromContext(ctx),
            input: body,
            // Fail closed: a lapsed plan, or an owner whose set cannot be read, refuses.
            isOwnerEntitled: async ({ ownerId }) => {
                const keys = await readEffectiveKeys({
                    userId: ownerId,
                    vertical: VerticalEnum.VENUE,
                    keys: [EntitlementKeyEnum.VENUE_RESERVATIONS]
                });
                return keys[EntitlementKeyEnum.VENUE_RESERVATIONS] === true;
            },
            // HOS-2277 / HOS-2278: asked only when the body carries a group or a
            // birthday; a missing key answers the same 409 RESERVATIONS_DISABLED.
            isOwnerGroupEntitled
        })
    });
    // Committed: the emails never fail the request (the notifiers swallow errors).
    await notifyReservationRequested(result);
    return { reservation: result.guestView };
}

/** Lists the caller's reservations. Exported standalone so the route test can call it directly. */
export async function handleListMyVenueReservations(ctx: Context) {
    return unwrapReservationResult({
        result: await service().listForGuest({ actor: getActorFromContext(ctx) })
    });
}

/** Cancels the caller's reservation. Exported standalone so the route test can call it directly. */
export async function handleCancelMyVenueReservation(
    ctx: Context,
    params: Record<string, unknown>
) {
    const result = unwrapReservationResult({
        result: await service().cancelByGuest({
            actor: getActorFromContext(ctx),
            reservationId: params.id as string
        })
    });
    await notifyReservationCancelledByGuest(result);
    // A cancelled group tells every member who had confirmed (HOS-2277).
    await notifyGroupCancelled({ data: result, cancelledBy: 'ORGANIZER' });
    return { reservation: result.guestView };
}

/** POST /protected/venue-reservations */
export const protectedRequestVenueReservationRoute = createProtectedRoute({
    method: 'post',
    actAs: 'DENY',
    path: '/',
    summary: 'Request a table or VIP reservation at a venue',
    description:
        'A guest with a verified email asks a venue for a table (food) or a table or box VIP (nightlife) for N people on a service date. It is a request: the venue answers in up to 24 hours (or until one hour before arrival). Answers 201 REQUESTED. 409 with details.reason NO_AVAILABILITY when the night cannot hold the party, DUPLICATE_REQUEST on a repeated identical request, PENDING_LIMIT_REACHED over three pending at the same venue; 400 with details.reason KIND_NOT_ALLOWED_FOR_BUSINESS_LINE, OUTSIDE_BOOKING_WINDOW, PARTY_SIZE_EXCEEDS_CAPACITY or GROUPS_NOT_ALLOWED. Optional groupName (a named group of two or more people, HOS-2277) and isBirthday (HOS-2278): when the owner plan lacks venue_group_reservations they answer 409 RESERVATIONS_DISABLED like a paused venue; 409 BIRTHDAY_NOT_AVAILABLE, BIRTHDAY_MIN_PARTY or BIRTHDAY_DAY_NOT_VALID when the benefit does not apply. Five requests per hour per account.',
    tags: ['Venue Reservations'],
    protectedTag: false,
    requestBody: VenueReservationRequestBodySchema,
    responseSchema: VenueReservationGuestOutputSchema,
    handler: async (
        ctx: Context,
        _params: Record<string, unknown>,
        body: Record<string, unknown>
    ) => handleRequestVenueReservation(ctx, body),
    options: {
        customRateLimit: { requests: 30, windowMs: 60_000 },
        middlewares: [venueReservationRequestRateLimit]
    }
});

/** GET /protected/me/venue-reservations */
export const protectedListMyVenueReservationsRoute = createProtectedRoute({
    method: 'get',
    path: '/',
    summary: 'List my venue reservations',
    description:
        'Returns the caller’s own reservations, newest service date first, with the venue name and slug. Never anyone else’s.',
    tags: ['Venue Reservations'],
    protectedTag: false,
    responseSchema: VenueReservationGuestListOutputSchema,
    handler: async (ctx: Context) => handleListMyVenueReservations(ctx),
    options: { customRateLimit: { requests: 60, windowMs: 60_000 } }
});

/** POST /protected/me/venue-reservations/{id}/cancel */
export const protectedCancelMyVenueReservationRoute = createProtectedRoute({
    method: 'post',
    actAs: 'DENY',
    successStatusCode: 200,
    path: '/{id}/cancel',
    summary: 'Cancel my venue reservation',
    description:
        'Cancels the caller’s own request or confirmed reservation up to two hours before the arrival; the venue gets an email. Later than that answers 409 ALREADY_EXISTS with details.reason TOO_LATE_TO_CANCEL. A reservation that is not the caller’s answers 404.',
    tags: ['Venue Reservations'],
    protectedTag: false,
    requestParams: { id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }) },
    responseSchema: VenueReservationGuestOutputSchema,
    handler: async (ctx: Context, params: Record<string, unknown>) =>
        handleCancelMyVenueReservation(ctx, params),
    options: { customRateLimit: { requests: 30, windowMs: 60_000 } }
});
