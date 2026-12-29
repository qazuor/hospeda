/**
 * The owner's side of departure reservations (HOS-1040). Like the venue ones,
 * the writes use the `delete` intent of the `departures` section, so an owner
 * who downgraded can still answer what already exists.
 *
 * @module routes/experience/protected/reservations
 */

import {
    ExperienceReservationDecisionSchema,
    ExperienceReservationOwnerListSchema,
    ExperienceReservationOwnerOutputSchema,
    VerticalEnum
} from '@repo/schemas';
import { ExperienceReservationService } from '@repo/service-core';
import type { Context } from 'hono';
import { z } from 'zod';
import { notifyExperienceReservation } from '../../../lib/experience-reservation-notifications';
import { unwrapReservationResult } from '../../../lib/venue-reservation-http';
import { getActorFromContext } from '../../../utils/actor';
import { createProtectedRoute } from '../../../utils/route-factory';
import { revalidateExperienceSeats } from '../reservation-side-effects';

let serviceInstance: ExperienceReservationService | undefined;

/** Built on first use, so importing the route constructs no model. */
function service(): ExperienceReservationService {
    serviceInstance ??= new ExperienceReservationService();
    return serviceInstance;
}

const idSchema = z.string().uuid({ message: 'zodError.common.id.invalidUuid' });
const reservationParams = { experienceId: idSchema, reservationId: idSchema };

const NOTICE_BY_ACTION = {
    ACCEPT: 'confirmed',
    REJECT: 'rejected',
    CANCEL_BY_OWNER: 'cancelledByOwner'
} as const;

/** Runs one owner action and mails the traveller. */
export async function handleOwnerExperienceReservationAction({
    ctx,
    params,
    body,
    action
}: {
    readonly ctx: Context;
    readonly params: Record<string, unknown>;
    readonly body?: Record<string, unknown>;
    readonly action: keyof typeof NOTICE_BY_ACTION;
}) {
    const { record, ownerView, releasedSeats } = unwrapReservationResult({
        result: await service().decide({
            actor: getActorFromContext(ctx),
            experienceId: params.experienceId as string,
            reservationId: params.reservationId as string,
            action,
            note: typeof body?.note === 'string' ? body.note : undefined
        })
    });
    if (releasedSeats) revalidateExperienceSeats({ experienceId: record.experience.id });
    await notifyExperienceReservation({ kind: NOTICE_BY_ACTION[action], record });
    return { reservation: ownerView };
}

/** Lists the reservations of one experience of the caller. */
export async function handleListExperienceReservations(
    ctx: Context,
    params: Record<string, unknown>
) {
    return unwrapReservationResult({
        result: await service().listForOwner({
            actor: getActorFromContext(ctx),
            experienceId: params.experienceId as string
        })
    });
}

/** GET /{experienceId}/reservations */
export const protectedListExperienceReservationsRoute = createProtectedRoute({
    method: 'get',
    emailUnverifiedOperation: 'READ_OWN',
    path: '/{experienceId}/reservations',
    summary: 'List the departure reservations of my experience',
    description:
        'Pending requests first. Carries what the traveller typed, never their email. Owner-only; readable after a downgrade.',
    listingAccess: {
        vertical: VerticalEnum.EXPERIENCE,
        operation: 'READ_OWN',
        idParam: 'experienceId',
        listingSection: { id: 'departures', intent: 'read' }
    },
    tags: ['Experience', 'Experience Reservations'],
    protectedTag: false,
    requestParams: { experienceId: idSchema },
    responseSchema: ExperienceReservationOwnerListSchema,
    handler: async (ctx: Context, params: Record<string, unknown>) =>
        handleListExperienceReservations(ctx, params),
    options: { customRateLimit: { requests: 120, windowMs: 60_000 } }
});

/** POST /{experienceId}/reservations/{reservationId}/accept */
export const protectedAcceptExperienceReservationRoute = createProtectedRoute({
    method: 'post',
    actAs: 'CONFIRM',
    successStatusCode: 200,
    path: '/{experienceId}/reservations/{reservationId}/accept',
    summary: 'Accept a departure reservation',
    description:
        'REQUESTED to CONFIRMED if the seats still fit, and the traveller is told. 409 NO_AVAILABILITY or INVALID_TRANSITION. Owner-only (anything foreign answers 404); not gated on the departures entitlement.',
    listingAccess: {
        vertical: VerticalEnum.EXPERIENCE,
        operation: 'EDIT',
        idParam: 'experienceId',
        listingSection: { id: 'departures', intent: 'delete' }
    },
    tags: ['Experience', 'Experience Reservations'],
    protectedTag: false,
    requestParams: reservationParams,
    responseSchema: ExperienceReservationOwnerOutputSchema,
    handler: async (ctx: Context, params: Record<string, unknown>) =>
        handleOwnerExperienceReservationAction({
            ctx,
            params,
            action: 'ACCEPT'
        }),
    options: { customRateLimit: { requests: 60, windowMs: 60_000 } }
});

/** POST /{experienceId}/reservations/{reservationId}/reject */
export const protectedRejectExperienceReservationRoute = createProtectedRoute({
    method: 'post',
    actAs: 'CONFIRM',
    successStatusCode: 200,
    path: '/{experienceId}/reservations/{reservationId}/reject',
    summary: 'Reject a departure reservation',
    description:
        'REQUESTED to REJECTED with an optional reason. Owner-only (anything foreign answers 404); not gated on the departures entitlement.',
    listingAccess: {
        vertical: VerticalEnum.EXPERIENCE,
        operation: 'EDIT',
        idParam: 'experienceId',
        listingSection: { id: 'departures', intent: 'delete' }
    },
    tags: ['Experience', 'Experience Reservations'],
    protectedTag: false,
    requestParams: reservationParams,
    requestBody: ExperienceReservationDecisionSchema,
    responseSchema: ExperienceReservationOwnerOutputSchema,
    handler: async (ctx: Context, params: Record<string, unknown>, body: Record<string, unknown>) =>
        handleOwnerExperienceReservationAction({
            ctx,
            params,
            body,
            action: 'REJECT'
        }),
    options: { customRateLimit: { requests: 60, windowMs: 60_000 } }
});

/** POST /{experienceId}/reservations/{reservationId}/cancel */
export const protectedCancelExperienceReservationRoute = createProtectedRoute({
    method: 'post',
    actAs: 'CONFIRM',
    successStatusCode: 200,
    path: '/{experienceId}/reservations/{reservationId}/cancel',
    summary: 'Cancel a departure reservation',
    description:
        'REQUESTED or CONFIRMED to CANCELLED_BY_OWNER with an optional reason. Owner-only (anything foreign answers 404); not gated on the departures entitlement.',
    listingAccess: {
        vertical: VerticalEnum.EXPERIENCE,
        operation: 'EDIT',
        idParam: 'experienceId',
        listingSection: { id: 'departures', intent: 'delete' }
    },
    tags: ['Experience', 'Experience Reservations'],
    protectedTag: false,
    requestParams: reservationParams,
    requestBody: ExperienceReservationDecisionSchema,
    responseSchema: ExperienceReservationOwnerOutputSchema,
    handler: async (ctx: Context, params: Record<string, unknown>, body: Record<string, unknown>) =>
        handleOwnerExperienceReservationAction({
            ctx,
            params,
            body,
            action: 'CANCEL_BY_OWNER'
        }),
    options: { customRateLimit: { requests: 60, windowMs: 60_000 } }
});
