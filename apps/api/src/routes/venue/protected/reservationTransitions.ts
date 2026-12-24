/**
 * The five owner transitions of a venue reservation (HOS-2275, T-4).
 *
 * ```
 * POST /api/v1/protected/venues/:id/reservations/:rid/accept
 * POST /api/v1/protected/venues/:id/reservations/:rid/reject      { note? }
 * POST /api/v1/protected/venues/:id/reservations/:rid/cancel      { note? }
 * POST /api/v1/protected/venues/:id/reservations/:rid/check-in
 * POST /api/v1/protected/venues/:id/reservations/:rid/no-show
 * ```
 *
 * ## Gating (spec 6.4 and the owner decision on downgrades)
 *
 * - `EDIT` with the `delete` intent of the `reservations` section. The resolver
 *   skips the section's entitlement key for `delete` (the pause and delete of a
 *   promotion rely on the same rule), so an owner whose plan no longer grants
 *   `venue_reservations` still accepts, rejects, cancels and marks the rows that
 *   exist (AC-14). They still need coverage (step 5): an owner with no plan at all
 *   answers 403 `NO_COVERAGE`, and the requests they never answered expire by cron.
 * - OWNER-ONLY: the service resolves the venue with the owner-edit check and the
 *   reservation by `venueId`, so a foreign venue and a reservation of another
 *   venue answer 404, never 403.
 * - Accept, reject and cancel mail the guest; check-in and no-show send nothing. Cancelling
 *   a group also mails every member who had confirmed (HOS-2277).
 *
 * @module routes/venue/protected/reservationTransitions
 */

import {
    VenueReservationDecisionBodySchema,
    VenueReservationOwnerOutputSchema,
    VerticalEnum
} from '@repo/schemas';
import type { VenueReservationOwnerResult } from '@repo/service-core';
import { VenueReservationService } from '@repo/service-core';
import type { Context } from 'hono';
import { z } from 'zod';
import { unwrapReservationResult } from '../../../lib/venue-reservation-http';
import {
    notifyGroupCancelled,
    notifyReservationAccepted,
    notifyReservationCancelledByVenue,
    notifyReservationRejected
} from '../../../lib/venue-reservation-notifications';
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

const reservationParams = {
    id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }),
    rid: z.string().uuid({ message: 'zodError.common.id.invalidUuid' })
};

/** One owner transition, in the order the routes below declare them. */
type OwnerAction = 'accept' | 'reject' | 'cancel' | 'check-in' | 'no-show';

/** Runs one owner transition and mails the guest when the action calls for it. */
export async function handleOwnerReservationAction({
    ctx,
    params,
    body,
    action
}: {
    readonly ctx: Context;
    readonly params: Record<string, unknown>;
    readonly body?: Record<string, unknown>;
    readonly action: OwnerAction;
}) {
    const input = {
        actor: getActorFromContext(ctx),
        venueId: params.id as string,
        reservationId: params.rid as string,
        note: typeof body?.note === 'string' ? body.note : undefined
    };
    const result: VenueReservationOwnerResult = unwrapReservationResult({
        result:
            action === 'accept'
                ? await service().accept(input)
                : action === 'reject'
                  ? await service().reject(input)
                  : action === 'cancel'
                    ? await service().cancelByVenue(input)
                    : action === 'check-in'
                      ? await service().checkIn(input)
                      : await service().markNoShow(input)
    });
    // The transition is committed: an email problem never fails the request
    // (the notifiers swallow their own errors). Check-in and no-show send nothing.
    if (action === 'accept') await notifyReservationAccepted(result);
    if (action === 'reject') await notifyReservationRejected(result);
    if (action === 'cancel') {
        await notifyReservationCancelledByVenue(result);
        // A cancelled group tells every member who had confirmed (HOS-2277).
        await notifyGroupCancelled({ data: result, cancelledBy: 'VENUE' });
    }
    return { reservation: result.ownerView };
}

/** POST /{id}/reservations/{rid}/accept */
export const protectedAcceptVenueReservationRoute = createProtectedRoute({
    method: 'post',
    actAs: 'CONFIRM',
    successStatusCode: 200,
    path: '/{id}/reservations/{rid}/accept',
    summary: 'Accept a pending reservation request',
    description:
        'REQUESTED to CONFIRMED, and the guest is told. Accepting twice, or accepting a request that expired, answers 409 ALREADY_EXISTS with details.reason INVALID_TRANSITION. Owner-only; not gated on venue_reservations.',
    listingAccess: {
        vertical: VerticalEnum.VENUE,
        operation: 'EDIT',
        idParam: 'id',
        listingSection: { id: RESERVATIONS_SECTION_ID, intent: 'delete' }
    },
    tags: ['Venue', 'Venue Reservations'],
    protectedTag: false,
    requestParams: reservationParams,
    responseSchema: VenueReservationOwnerOutputSchema,
    handler: async (ctx: Context, params: Record<string, unknown>) =>
        handleOwnerReservationAction({ ctx, params, action: 'accept' }),
    options: { customRateLimit: { requests: 60, windowMs: 60_000 } }
});

/** POST /{id}/reservations/{rid}/reject */
export const protectedRejectVenueReservationRoute = createProtectedRoute({
    method: 'post',
    actAs: 'CONFIRM',
    successStatusCode: 200,
    path: '/{id}/reservations/{rid}/reject',
    summary: 'Reject a pending reservation request',
    description:
        'REQUESTED to REJECTED with an optional reason, and the guest is told. The people the request held are released. Owner-only; not gated on venue_reservations.',
    listingAccess: {
        vertical: VerticalEnum.VENUE,
        operation: 'EDIT',
        idParam: 'id',
        listingSection: { id: RESERVATIONS_SECTION_ID, intent: 'delete' }
    },
    tags: ['Venue', 'Venue Reservations'],
    protectedTag: false,
    requestParams: reservationParams,
    requestBody: VenueReservationDecisionBodySchema,
    responseSchema: VenueReservationOwnerOutputSchema,
    handler: async (ctx: Context, params: Record<string, unknown>, body: Record<string, unknown>) =>
        handleOwnerReservationAction({ ctx, params, body, action: 'reject' }),
    options: { customRateLimit: { requests: 60, windowMs: 60_000 } }
});

/** POST /{id}/reservations/{rid}/cancel */
export const protectedCancelVenueReservationRoute = createProtectedRoute({
    method: 'post',
    actAs: 'CONFIRM',
    successStatusCode: 200,
    path: '/{id}/reservations/{rid}/cancel',
    summary: 'Cancel a reservation as the venue',
    description:
        'REQUESTED or CONFIRMED to CANCELLED_BY_VENUE with an optional reason. The guest always gets an email. Owner-only; not gated on venue_reservations.',
    listingAccess: {
        vertical: VerticalEnum.VENUE,
        operation: 'EDIT',
        idParam: 'id',
        listingSection: { id: RESERVATIONS_SECTION_ID, intent: 'delete' }
    },
    tags: ['Venue', 'Venue Reservations'],
    protectedTag: false,
    requestParams: reservationParams,
    requestBody: VenueReservationDecisionBodySchema,
    responseSchema: VenueReservationOwnerOutputSchema,
    handler: async (ctx: Context, params: Record<string, unknown>, body: Record<string, unknown>) =>
        handleOwnerReservationAction({ ctx, params, body, action: 'cancel' }),
    options: { customRateLimit: { requests: 60, windowMs: 60_000 } }
});

/** POST /{id}/reservations/{rid}/check-in */
export const protectedCheckInVenueReservationRoute = createProtectedRoute({
    method: 'post',
    actAs: 'CONFIRM',
    successStatusCode: 200,
    path: '/{id}/reservations/{rid}/check-in',
    summary: 'Mark that the guest arrived',
    description:
        'CONFIRMED to CHECKED_IN, by hand, from the reservation day on (Argentina time); earlier answers 409 TOO_EARLY_TO_MARK (also details.reason). Owner-only; not gated on venue_reservations.',
    listingAccess: {
        vertical: VerticalEnum.VENUE,
        operation: 'EDIT',
        idParam: 'id',
        listingSection: { id: RESERVATIONS_SECTION_ID, intent: 'delete' }
    },
    tags: ['Venue', 'Venue Reservations'],
    protectedTag: false,
    requestParams: reservationParams,
    responseSchema: VenueReservationOwnerOutputSchema,
    handler: async (ctx: Context, params: Record<string, unknown>) =>
        handleOwnerReservationAction({ ctx, params, action: 'check-in' }),
    options: { customRateLimit: { requests: 120, windowMs: 60_000 } }
});

/** POST /{id}/reservations/{rid}/no-show */
export const protectedNoShowVenueReservationRoute = createProtectedRoute({
    method: 'post',
    actAs: 'CONFIRM',
    successStatusCode: 200,
    path: '/{id}/reservations/{rid}/no-show',
    summary: 'Mark that the guest did not show up',
    description:
        'CONFIRMED to NO_SHOW, by hand only. It raises the internal no-show count of that guest at this venue and has no automatic consequence. Owner-only; not gated on venue_reservations.',
    listingAccess: {
        vertical: VerticalEnum.VENUE,
        operation: 'EDIT',
        idParam: 'id',
        listingSection: { id: RESERVATIONS_SECTION_ID, intent: 'delete' }
    },
    tags: ['Venue', 'Venue Reservations'],
    protectedTag: false,
    requestParams: reservationParams,
    responseSchema: VenueReservationOwnerOutputSchema,
    handler: async (ctx: Context, params: Record<string, unknown>) =>
        handleOwnerReservationAction({ ctx, params, action: 'no-show' }),
    options: { customRateLimit: { requests: 120, windowMs: 60_000 } }
});
