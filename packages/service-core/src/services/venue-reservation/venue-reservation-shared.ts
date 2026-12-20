/**
 * venue-reservation-shared.ts
 *
 * Small helpers the venue reservation, group and birthday services share
 * (HOS-2275, HOS-2277, HOS-2278): the refusal shape, the error mapper and the
 * ownership check. They live apart so each service file stays under the size
 * limit and the three never drift on how a refusal looks.
 *
 * @module venue-reservation/shared
 */

import type { VenueModel } from '@repo/db';
import { ServiceErrorCode, type VenueReservationReason } from '@repo/schemas';
import type { Actor, ServiceOutput } from '../../types';
import { ServiceError } from '../../types';
import { liveParentOrNull } from '../../utils/live-parent';
import { checkVenueCanEditOwn } from '../venue/venue.permissions';

/** Throws a business-rule refusal carrying its stable `details.reason`. */
export function refuse(
    code: ServiceErrorCode,
    reason: VenueReservationReason,
    message: string
): never {
    throw new ServiceError(code, message, { reason }, reason);
}

/** Maps anything thrown to the `error` branch of a {@link ServiceOutput}. */
export function toErrorOutput<T>(err: unknown, fallback: string): ServiceOutput<T> {
    if (err instanceof ServiceError) {
        return {
            error: {
                code: err.code,
                message: err.message,
                ...(err.details === undefined ? {} : { details: err.details }),
                ...(err.reason === undefined ? {} : { reason: err.reason })
            }
        };
    }
    return {
        error: {
            code: ServiceErrorCode.INTERNAL_ERROR,
            message: err instanceof Error ? err.message : fallback
        }
    };
}

/** Joins the zod issues of a failed parse into one message. */
export function zodMessage(error: {
    issues: readonly { path: PropertyKey[]; message: string }[];
}): string {
    return error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
}

/** Loads a live venue or throws NOT_FOUND. */
export async function requireLiveVenue({
    venues,
    venueId
}: {
    readonly venues: Pick<VenueModel, 'findById'>;
    readonly venueId: string;
}) {
    const venue = liveParentOrNull({ entity: await venues.findById(venueId) });
    if (!venue) throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Venue not found');
    return venue;
}

/**
 * Loads a live venue the actor may manage. An actor without the permission
 * gets NOT_FOUND, not FORBIDDEN: the id of a venue that is not theirs must
 * not confirm it exists (error-contract).
 */
export async function requireManagedVenue({
    venues,
    actor,
    venueId
}: {
    readonly venues: Pick<VenueModel, 'findById'>;
    readonly actor: Actor;
    readonly venueId: string;
}) {
    const venue = await requireLiveVenue({ venues, venueId });
    try {
        checkVenueCanEditOwn(actor, venue);
    } catch (err) {
        if (err instanceof ServiceError && err.code === ServiceErrorCode.FORBIDDEN) {
            throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Venue not found');
        }
        throw err;
    }
    return venue;
}
