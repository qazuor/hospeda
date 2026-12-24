/**
 * The member's and the organizer's side of named group reservations (HOS-2277).
 *
 * ```
 * POST /api/v1/protected/venue-group-invites/:token/join                    join a group
 * GET  /api/v1/protected/me/venue-group-memberships                         my memberships
 * POST /api/v1/protected/me/venue-group-memberships/:id/leave               leave one
 * POST /api/v1/protected/me/venue-reservations/:id/group-link/close         close the link
 * ```
 *
 * ## Authentication and the verified email
 *
 * Like `guest.ts`, no route declares `emailUnverifiedOperation`: the pipeline
 * answers 401 without a session and 403 `EMAIL_NOT_VERIFIED` with an unverified
 * email before the handler runs, and the service checks the flag again on `join`.
 *
 * ## Authorization by row, never by plan
 *
 * No route declares a permission. A membership or a reservation that is not the
 * caller's answers 404 (never 403), and so does an unknown, closed or finished
 * invite. These routes do NOT read the owner's plan: after a downgrade a group
 * already confirmed keeps working (AC-14), so joining, leaving and closing the
 * link check the ROW state only. Only creating a NEW group is gated, in `request`.
 *
 * @module routes/venue-reservation/protected/group
 */

import {
    VenueReservationMemberListOutputSchema,
    VenueReservationMemberOutputSchema
} from '@repo/schemas';
import { VenueGroupService } from '@repo/service-core';
import type { Context } from 'hono';
import { z } from 'zod';
import { unwrapReservationResult } from '../../../lib/venue-reservation-http';
import { notifyGroupJoined } from '../../../lib/venue-reservation-notifications';
import { venueGroupJoinRateLimit } from '../../../middlewares/venue-reservation-rate-limits';
import { getActorFromContext } from '../../../utils/actor';
import { createProtectedRoute } from '../../../utils/route-factory';

let serviceInstance: VenueGroupService | undefined;

/**
 * The group service, built on first use. Not at import time: the venue route
 * aggregator is reached by every venue test, and building the service constructs
 * its models.
 */
function service(): VenueGroupService {
    serviceInstance ??= new VenueGroupService();
    return serviceInstance;
}

/**
 * The invite token is deliberately NOT format-validated here: a malformed token
 * must answer the same 404 as an unknown one, never a 400 that tells a prober
 * which shape is valid. The service rejects the shape.
 */
const tokenParam = { token: z.string().min(1) };

const idParam = { id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }) };

/** Answer of `POST .../group-link/close`. */
export const VenueGroupLinkCloseOutputSchema = z.object({
    reservationId: z.string().uuid(),
    closedAt: z.string()
});

/** Joins a group. Exported standalone so the route test can call it directly. */
export async function handleJoinVenueGroup(ctx: Context, params: Record<string, unknown>) {
    const actor = getActorFromContext(ctx);
    const result = unwrapReservationResult({
        result: await service().join({ actor, token: params.token as string })
    });
    // Committed: the emails never fail the join (the notifiers swallow errors).
    await notifyGroupJoined({ memberId: actor.id, result });
    return { membership: result.membership };
}

/** Lists the caller's memberships. Exported standalone so the route test can call it directly. */
export async function handleListMyVenueGroupMemberships(ctx: Context) {
    return unwrapReservationResult({
        result: await service().listMyMemberships({ actor: getActorFromContext(ctx) })
    });
}

/** Leaves a group. Exported standalone so the route test can call it directly. */
export async function handleLeaveVenueGroup(ctx: Context, params: Record<string, unknown>) {
    const membership = unwrapReservationResult({
        result: await service().leave({
            actor: getActorFromContext(ctx),
            membershipId: params.id as string
        })
    });
    return { membership };
}

/** Closes the invite link. Exported standalone so the route test can call it directly. */
export async function handleCloseVenueGroupLink(ctx: Context, params: Record<string, unknown>) {
    const closed = unwrapReservationResult({
        result: await service().closeLink({
            actor: getActorFromContext(ctx),
            reservationId: params.id as string
        })
    });
    return { reservationId: closed.reservationId, closedAt: closed.closedAt.toISOString() };
}

/** POST /protected/venue-group-invites/{token}/join */
export const protectedJoinVenueGroupRoute = createProtectedRoute({
    method: 'post',
    actAs: 'DENY',
    path: '/{token}/join',
    summary: 'Confirm that I am going with a group',
    description:
        'A signed-in user with a verified email joins a named group reservation through its invite link. 201 with the membership. An unknown, malformed or closed link, a group that is not confirmed and a night already past all answer the same 404. 409 ALREADY_EXISTS with details.reason GROUP_FULL when every seat is taken, ALREADY_MEMBER when the caller already confirmed (or is the organizer). The venue plan is not read: a group already confirmed keeps accepting members. Ten joins per hour per account.',
    tags: ['Venue Reservations'],
    protectedTag: false,
    requestParams: tokenParam,
    responseSchema: VenueReservationMemberOutputSchema,
    handler: async (ctx: Context, params: Record<string, unknown>) =>
        handleJoinVenueGroup(ctx, params),
    options: {
        customRateLimit: { requests: 30, windowMs: 60_000 },
        middlewares: [venueGroupJoinRateLimit]
    }
});

/** GET /protected/me/venue-group-memberships */
export const protectedListMyVenueGroupMembershipsRoute = createProtectedRoute({
    method: 'get',
    path: '/',
    summary: 'List the groups I joined',
    description:
        'Returns the caller’s own memberships with the group name, venue, date, time and status. Never another member and never the organizer’s phone.',
    tags: ['Venue Reservations'],
    protectedTag: false,
    responseSchema: VenueReservationMemberListOutputSchema,
    handler: async (ctx: Context) => handleListMyVenueGroupMemberships(ctx),
    options: { customRateLimit: { requests: 60, windowMs: 60_000 } }
});

/** POST /protected/me/venue-group-memberships/{id}/leave */
export const protectedLeaveVenueGroupRoute = createProtectedRoute({
    method: 'post',
    actAs: 'DENY',
    successStatusCode: 200,
    path: '/{id}/leave',
    summary: 'Leave a group',
    description:
        'Leaves a group the caller joined, up to two hours before the arrival; later answers 409 ALREADY_EXISTS with details.reason TOO_LATE_TO_CANCEL. A membership that is not the caller’s, unknown or already over answers 404.',
    tags: ['Venue Reservations'],
    protectedTag: false,
    requestParams: idParam,
    responseSchema: VenueReservationMemberOutputSchema,
    handler: async (ctx: Context, params: Record<string, unknown>) =>
        handleLeaveVenueGroup(ctx, params),
    options: { customRateLimit: { requests: 30, windowMs: 60_000 } }
});

/** POST /protected/me/venue-reservations/{id}/group-link/close */
export const protectedCloseVenueGroupLinkRoute = createProtectedRoute({
    method: 'post',
    actAs: 'DENY',
    successStatusCode: 200,
    path: '/{id}/group-link/close',
    summary: 'Close the invite link of my group',
    description:
        'The organizer closes the invite link of their own confirmed group: nobody else can join, members already confirmed stay. Idempotent. A reservation that is not the caller’s, is not a group or has no link yet answers 404.',
    tags: ['Venue Reservations'],
    protectedTag: false,
    requestParams: idParam,
    responseSchema: VenueGroupLinkCloseOutputSchema,
    handler: async (ctx: Context, params: Record<string, unknown>) =>
        handleCloseVenueGroupLink(ctx, params),
    options: { customRateLimit: { requests: 30, windowMs: 60_000 } }
});
