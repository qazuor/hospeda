/**
 * Shared service instance and result helper of the venue notification routes
 * (HOS-2266). It composes the two service ports from the plan gate.
 *
 * @module utils/venue-notifications/notification-service
 */
import { getDb, venues } from '@repo/db';
import { ServiceErrorCode } from '@repo/schemas';
import { VenueNotificationSubscriptionService } from '@repo/service-core';
// Same module instance `utils/response-helpers` compares against (see brochure.ts).
import { ServiceError } from '@repo/service-core/types';
import { inArray } from 'drizzle-orm';
import type { Context } from 'hono';
import { apiLogger } from '../logger';
import { createErrorResponse } from '../response-helpers';
import { readVenueNotificationGate } from './gate';

/**
 * Port: which of these venues currently send notifications. Reads the venue
 * facts, then asks {@link readVenueNotificationGate}. A venue the query did not
 * return is `false`; a thrown error propagates and the service treats it as
 * `false` (fail closed).
 */
export async function isNotificationsEnabledForVenues({
    venueIds
}: {
    readonly venueIds: readonly string[];
}): Promise<ReadonlyMap<string, boolean>> {
    if (venueIds.length === 0) return new Map();
    const rows = await getDb()
        .select({
            id: venues.id,
            ownerId: venues.ownerId,
            publicationStatus: venues.publicationStatus,
            deletedAt: venues.deletedAt
        })
        .from(venues)
        .where(inArray(venues.id, [...venueIds]));
    const gate = await readVenueNotificationGate({ venues: rows });
    return new Map(venueIds.map((id) => [id, gate.get(id) === true]));
}

/**
 * Port: whether one OWNER's plan holds the key, for the follower summary.
 * Composed from {@link readVenueNotificationGate} with a synthetic published,
 * live venue so the key lookup is the one source of truth.
 */
export async function isOwnerNotificationsEntitled({
    ownerId
}: {
    readonly ownerId: string;
}): Promise<boolean> {
    const gate = await readVenueNotificationGate({
        venues: [{ id: ownerId, ownerId, publicationStatus: 'PUBLISHED', deletedAt: null }]
    });
    return gate.get(ownerId) === true;
}

/** The one service the venue notification routes share. */
export const venueNotificationService = new VenueNotificationSubscriptionService({
    logger: apiLogger,
    isNotificationsEnabled: isNotificationsEnabledForVenues,
    isOwnerEntitled: isOwnerNotificationsEntitled
});

/**
 * Unwraps a service output: returns the data, or the error response the contract
 * asks for.
 *
 * - A `VALIDATION_ERROR` of the service is a well-formed request that cannot be
 *   processed (the venue plan has no notifications, the owner follows their own
 *   venue): it answers **422**, with the machine reason in BOTH `error.reason` and
 *   `error.details.reason` because the web branches on the details of a 422.
 *   (`ServiceError` maps `VALIDATION_ERROR` to 400, so this answers the 422
 *   directly, like `integration-client/admin/clients.ts`.)
 * - Anything else is thrown as a {@link ServiceError} and the error handler turns
 *   it into the contract's status (404, 401, 403 `LIMIT_REACHED`/`ENTITLEMENT_REQUIRED`).
 *   The service's `reason` is copied into `details.reason` too.
 *
 * @param result - The service output.
 * @param ctx - The request context, used to build the 422 response.
 */
export function unwrapVenueNotificationResult<T>(
    result: {
        readonly data?: T;
        readonly error?: {
            readonly code: ConstructorParameters<typeof ServiceError>[0];
            readonly message: string;
            readonly details?: unknown;
            readonly reason?: string;
        };
    },
    ctx: Context
): T | Response {
    if (!result.error) return result.data as T;
    const { code, message, details, reason } = result.error;
    const base =
        details !== null && typeof details === 'object' && !Array.isArray(details)
            ? (details as Record<string, unknown>)
            : undefined;
    const merged = reason === undefined ? details : { ...base, reason };
    if (code === ServiceErrorCode.VALIDATION_ERROR) {
        const resolvedReason =
            reason ?? (typeof base?.reason === 'string' ? (base.reason as string) : undefined);
        return createErrorResponse(
            { code, message, details: merged, reason: resolvedReason },
            ctx,
            422
        );
    }
    throw new ServiceError(code, message, merged, reason);
}
