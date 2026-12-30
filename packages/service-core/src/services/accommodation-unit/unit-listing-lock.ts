/**
 * The first step of every change to the units of a complex or hotel (HOS-55): take the listing,
 * check who asks, and check it has units at all.
 *
 * Lock order of the whole program: publication, listing, group, units by `id`.
 *
 * @module services/accommodation-unit/unit-listing-lock
 */
import {
    accommodations,
    accommodationUnitGroups,
    and,
    type DrizzleClient,
    eq,
    isNull,
    type SelectAccommodationUnitGroup
} from '@repo/db';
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

/** The name of a group in the "not found" answers. */
export const UNIT_GROUP_ENTITY_NAME = 'accommodationUnitGroup';

/** A listing of any family whose row is locked by the transaction. */
export type LockedListing = Pick<
    typeof accommodations.$inferSelect,
    | 'id'
    | 'ownerId'
    | 'name'
    | 'slug'
    | 'destinationId'
    | 'family'
    | 'unitNoun'
    | 'publicationStatus'
>;

/** A complex or hotel whose row is locked by the transaction. */
export interface LockedUnitListing {
    readonly id: string;
    readonly ownerId: string;
    readonly name: string;
    /** With `destinationId`, what the refresh of its cached pages needs. */
    readonly slug: string;
    readonly destinationId: string;
    readonly family: Exclude<AccommodationFamily, 'SINGLE'>;
    readonly unitNoun: UnitNoun;
    /** A `PublicationStatusEnum` value; the column is typed as text. */
    readonly publicationStatus: string;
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
 * Refuses a change that leaves the listing with more groups or units than it may have.
 *
 * @param input.count - How many it would have
 * @param input.max - Its maximum
 * @throws {ServiceError} `UNIT_COUNT_EXCEEDED`
 */
export function assertUnitCount({
    count,
    max
}: {
    readonly count: number;
    readonly max: number;
}): void {
    if (count > max) {
        throw unitRefusal({
            code: ServiceErrorCode.UNIT_COUNT_EXCEEDED,
            message: `The listing would go over its maximum of ${max}`,
            details: { max }
        });
    }
}

/**
 * Locks a listing of any family the actor may edit, until the transaction ends.
 *
 * Whoever may edit the listing may edit its units: the owner, staff with the permission, and
 * support inside an authorized action 15. The answer to anybody else is the one of a listing that
 * does not exist.
 *
 * @param input.accommodationId - The listing
 * @param input.actor - Who asks
 * @param input.tx - The transaction of the change
 * @returns The locked listing
 * @throws {ServiceError} `NOT_FOUND` when it is missing, deleted or of somebody else
 */
export async function lockEditableListing({
    accommodationId,
    actor,
    tx
}: {
    readonly accommodationId: string;
    readonly actor: Actor;
    readonly tx: DrizzleClient;
}): Promise<LockedListing> {
    const [listing] = await tx
        .select({
            id: accommodations.id,
            ownerId: accommodations.ownerId,
            name: accommodations.name,
            slug: accommodations.slug,
            destinationId: accommodations.destinationId,
            family: accommodations.family,
            unitNoun: accommodations.unitNoun,
            publicationStatus: accommodations.publicationStatus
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
    return listing;
}

/**
 * Locks a complex or hotel the actor may edit, until the transaction ends.
 *
 * @param input.accommodationId - The listing
 * @param input.actor - Who asks
 * @param input.tx - The transaction of the change
 * @returns The locked listing
 * @throws {ServiceError} `NOT_FOUND` when it is missing, deleted or of somebody else;
 *   `FAMILY_HAS_NO_UNITS` when it is a common listing
 */
export async function lockUnitListing(input: {
    readonly accommodationId: string;
    readonly actor: Actor;
    readonly tx: DrizzleClient;
}): Promise<LockedUnitListing> {
    const listing = await lockEditableListing(input);
    const { family, unitNoun } = listing;
    // A CHECK of the table ties both: only a common listing has no word for its units.
    if (family === 'SINGLE' || unitNoun === null) {
        throw unitRefusal({
            code: ServiceErrorCode.FAMILY_HAS_NO_UNITS,
            message: 'A common listing has no units'
        });
    }
    return { ...listing, family, unitNoun };
}

/**
 * Locks a live group of a listing the transaction already holds. One of another listing does not
 * exist, even when both have the same owner.
 *
 * @param input.accommodationId - The locked listing
 * @param input.groupId - The group
 * @param input.tx - The transaction of the change
 * @throws {ServiceError} `NOT_FOUND`
 */
export async function lockUnitGroup({
    accommodationId,
    groupId,
    tx
}: {
    readonly accommodationId: string;
    readonly groupId: string;
    readonly tx: DrizzleClient;
}): Promise<SelectAccommodationUnitGroup> {
    const [group] = await tx
        .select()
        .from(accommodationUnitGroups)
        .where(
            and(
                eq(accommodationUnitGroups.id, groupId),
                eq(accommodationUnitGroups.accommodationId, accommodationId),
                isNull(accommodationUnitGroups.deletedAt)
            )
        )
        .for('update');
    if (!group) throw entityNotFoundError({ entityName: UNIT_GROUP_ENTITY_NAME });
    return group;
}
