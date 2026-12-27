/**
 * The first step of every change to the units of a complex or hotel (HOS-55): take the listing,
 * check who asks, and check it has units at all.
 *
 * Lock order of the whole program: publication, listing, group, units by `id`.
 *
 * @module services/accommodation-unit/unit-listing-lock
 */
import { accommodations, and, type DrizzleClient, eq, isNull } from '@repo/db';
import { type AccommodationFamily, ServiceErrorCode, type UnitNoun } from '@repo/schemas';
import { type Actor, ServiceError } from '../../types';
import { maskForeignRowRefusal } from '../../utils';
import { entityNotFoundError } from '../../utils/not-found';
import { checkCanEditContent } from '../accommodation/accommodation.content-permission';
import { ACCOMMODATION_ENTITY_NAME } from '../entity-names';

/** How many live groups a listing may have. */
export const MAX_UNIT_GROUPS_PER_LISTING = 50;

/** How many live units a listing may have, among all its groups. */
export const MAX_UNITS_PER_LISTING = 300;

/** A complex or hotel whose row is locked by the transaction. */
export interface LockedUnitListing {
    readonly id: string;
    readonly ownerId: string;
    readonly family: Exclude<AccommodationFamily, 'SINGLE'>;
    readonly unitNoun: UnitNoun;
}

/**
 * Builds a refusal of the units program. The code travels also as `reason`, the only one of the
 * two that always reaches the client.
 *
 * @param input.code - The code
 * @param input.message - English text for the logs
 * @param input.details - The public details of the code, when it has any
 */
export function unitRefusal({
    code,
    message,
    details
}: {
    readonly code: ServiceErrorCode;
    readonly message: string;
    readonly details?: Readonly<Record<string, unknown>>;
}): ServiceError {
    return new ServiceError(code, message, details, code);
}

/**
 * Locks a complex or hotel the actor may edit, until the transaction ends.
 *
 * Whoever may edit the listing may edit its units: the owner, staff with the permission, and
 * support inside an authorized action 15. The answer to anybody else is the one of a listing that
 * does not exist.
 *
 * @param input.accommodationId - The listing
 * @param input.actor - Who asks
 * @param input.tx - The transaction of the change
 * @returns The locked listing
 * @throws {ServiceError} `NOT_FOUND` when it is missing, deleted or of somebody else;
 *   `FAMILY_HAS_NO_UNITS` when it is a common listing
 */
export async function lockUnitListing({
    accommodationId,
    actor,
    tx
}: {
    readonly accommodationId: string;
    readonly actor: Actor;
    readonly tx: DrizzleClient;
}): Promise<LockedUnitListing> {
    const [listing] = await tx
        .select({
            id: accommodations.id,
            ownerId: accommodations.ownerId,
            family: accommodations.family,
            unitNoun: accommodations.unitNoun
        })
        .from(accommodations)
        .where(and(eq(accommodations.id, accommodationId), isNull(accommodations.deletedAt)))
        .for('update');
    if (!listing) throw entityNotFoundError({ entityName: ACCOMMODATION_ENTITY_NAME });
    try {
        checkCanEditContent(actor, listing);
    } catch (error) {
        throw maskForeignRowRefusal({
            error,
            actor,
            entity: listing,
            entityName: ACCOMMODATION_ENTITY_NAME
        });
    }
    const { family, unitNoun } = listing;
    // A CHECK of the table ties both: only a common listing has no word for its units.
    if (family === 'SINGLE' || unitNoun === null) {
        throw unitRefusal({
            code: ServiceErrorCode.FAMILY_HAS_NO_UNITS,
            message: 'A common listing has no units'
        });
    }
    return { id: listing.id, ownerId: listing.ownerId, family, unitNoun };
}
