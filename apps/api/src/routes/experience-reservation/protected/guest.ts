/**
 * The traveller's side of departure reservations (HOS-1040).
 *
 * ```
 * POST /api/v1/protected/experience-departure-reservations
 * GET  /api/v1/protected/me/experience-departure-reservations
 * POST /api/v1/protected/me/experience-departure-reservations/:id/cancel
 * ```
 *
 * No permission: a traveller acts on their own rows, and anybody else's
 * reservation answers 404.
 *
 * @module routes/experience-reservation/protected/guest
 */

import {
    EntitlementKeyEnum,
    ExperienceReservationGuestListSchema,
    ExperienceReservationGuestOutputSchema,
    ExperienceReservationRequestSchema,
    isUnlimitedLimit,
    LimitKeyEnum,
    VerticalEnum
} from '@repo/schemas';
import { ExperienceReservationService } from '@repo/service-core';
import type { Context } from 'hono';
import { z } from 'zod';
import { notifyExperienceReservation } from '../../../lib/experience-reservation-notifications';
import { unwrapReservationResult } from '../../../lib/venue-reservation-http';
import { experienceReservationRequestRateLimit } from '../../../middlewares/experience-reservation-rate-limits';
import { getActorFromContext } from '../../../utils/actor';
import { readEffectiveKeys, readEffectiveLimit } from '../../../utils/listing-access/user-gate';
import { createProtectedRoute } from '../../../utils/route-factory';
import { revalidateExperienceSeats } from '../../experience/reservation-side-effects';

let serviceInstance: ExperienceReservationService | undefined;

/** Built on first use, so importing the route constructs no model. */
function service(): ExperienceReservationService {
    serviceInstance ??= new ExperienceReservationService();
    return serviceInstance;
}

/** Requests seats. Exported so the route test can call it directly. */
export async function handleRequestExperienceReservation(
    ctx: Context,
    body: Record<string, unknown>
) {
    const { record, guestView } = unwrapReservationResult({
        result: await service().request({
            actor: getActorFromContext(ctx),
            input: body,
            // Fail closed: a plan that cannot be read takes no requests.
            ownerAllowance: async ({ userId }) => {
                const key = EntitlementKeyEnum.MANAGE_EXPERIENCE_DEPARTURES;
                const vertical = VerticalEnum.EXPERIENCE;
                const [keys, raw] = await Promise.all([
                    readEffectiveKeys({ userId, vertical, keys: [key] }),
                    readEffectiveLimit({
                        userId,
                        vertical,
                        key: LimitKeyEnum.MAX_EXPERIENCE_DEPARTURES
                    })
                ]);
                return {
                    enabled: keys[key] === true,
                    limit: isUnlimitedLimit({ value: raw }) ? null : raw
                };
            }
        })
    });
    await notifyExperienceReservation({ kind: 'requested', record });
    await notifyExperienceReservation({ kind: 'new', record });
    return { reservation: guestView };
}

/** Lists the caller's reservations. */
export async function handleListMyExperienceReservations(ctx: Context) {
    return unwrapReservationResult({
        result: await service().listForGuest({ actor: getActorFromContext(ctx) })
    });
}

/** Cancels the caller's reservation. */
export async function handleCancelMyExperienceReservation(
    ctx: Context,
    params: Record<string, unknown>
) {
    const { record, guestView, releasedSeats } = unwrapReservationResult({
        result: await service().cancelByGuest({
            actor: getActorFromContext(ctx),
            reservationId: params.id as string
        })
    });
    if (releasedSeats) revalidateExperienceSeats({ experienceId: record.experience.id });
    await notifyExperienceReservation({ kind: 'cancelledByGuest', record });
    return { reservation: guestView };
}

/** POST /protected/experience-departure-reservations */
export const protectedRequestExperienceReservationRoute = createProtectedRoute({
    method: 'post',
    actAs: 'DENY',
    path: '/',
    summary: 'Request seats on an experience departure',
    description:
        'A traveller with a verified email asks for 1 to 50 seats. It is a request with no payment. 409 with details.reason NO_AVAILABILITY, RESERVATIONS_DISABLED, DUPLICATE_REQUEST or PENDING_LIMIT_REACHED; 400 with OUTSIDE_BOOKING_WINDOW under two hours before the start. Five requests per hour per account.',
    tags: ['Experience Reservations'],
    protectedTag: false,
    requestBody: ExperienceReservationRequestSchema,
    responseSchema: ExperienceReservationGuestOutputSchema,
    handler: async (
        ctx: Context,
        _params: Record<string, unknown>,
        body: Record<string, unknown>
    ) => handleRequestExperienceReservation(ctx, body),
    options: {
        customRateLimit: { requests: 30, windowMs: 60_000 },
        middlewares: [experienceReservationRequestRateLimit]
    }
});

/** GET /protected/me/experience-departure-reservations */
export const protectedListMyExperienceReservationsRoute = createProtectedRoute({
    method: 'get',
    path: '/',
    summary: 'List my experience departure reservations',
    description: 'The caller’s own reservations, newest departure first.',
    tags: ['Experience Reservations'],
    protectedTag: false,
    responseSchema: ExperienceReservationGuestListSchema,
    handler: async (ctx: Context) => handleListMyExperienceReservations(ctx),
    options: { customRateLimit: { requests: 60, windowMs: 60_000 } }
});

/** POST /protected/me/experience-departure-reservations/{id}/cancel */
export const protectedCancelMyExperienceReservationRoute = createProtectedRoute({
    method: 'post',
    actAs: 'DENY',
    successStatusCode: 200,
    path: '/{id}/cancel',
    summary: 'Cancel my experience departure reservation',
    description:
        'Cancels the caller’s own request or confirmed reservation up to two hours before the start. A reservation that is not the caller’s answers 404.',
    tags: ['Experience Reservations'],
    protectedTag: false,
    requestParams: { id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }) },
    responseSchema: ExperienceReservationGuestOutputSchema,
    handler: async (ctx: Context, params: Record<string, unknown>) =>
        handleCancelMyExperienceReservation(ctx, params),
    options: { customRateLimit: { requests: 30, windowMs: 60_000 } }
});
