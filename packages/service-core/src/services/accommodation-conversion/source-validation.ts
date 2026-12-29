/**
 * Reading and validating the listings that take part in a conversion (HOS-55, U13.5).
 *
 * @module services/accommodation-conversion/source-validation
 */

import { accommodations, asc, type DrizzleClient, inArray } from '@repo/db';
import { type AccommodationFamily, PublicationStatusEnum, ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../types';

/** The columns the source validation needs from each listing. */
export interface ListingSource {
    readonly id: string;
    readonly ownerId: string;
    readonly family: AccommodationFamily;
    readonly publicationStatus: string;
    readonly deletedAt: Date | null;
}

/**
 * Reads the requested listings and shares them until the transaction ends.
 *
 * Whoever changes the family of a listing holds it `FOR UPDATE`: this read waits for that change
 * and returns the committed family, and a change that starts later waits for the conversion. The
 * order by id is the same for every request, so two of them never wait for each other.
 *
 * @param db - The transaction client.
 * @param ids - The listing ids (deduplicated by the caller).
 */
export async function shareListings(
    db: DrizzleClient,
    ids: readonly string[]
): Promise<ListingSource[]> {
    if (ids.length === 0) return [];
    return db
        .select({
            id: accommodations.id,
            ownerId: accommodations.ownerId,
            family: accommodations.family,
            publicationStatus: accommodations.publicationStatus,
            deletedAt: accommodations.deletedAt
        })
        .from(accommodations)
        .where(inArray(accommodations.id, [...ids]))
        .orderBy(asc(accommodations.id))
        .for('key share');
}

/**
 * The `CONVERSION_SOURCES_INVALID` refusal, carrying its stable reason.
 *
 * @param reason - The machine-readable reason.
 */
export function invalidSources(reason: string): ServiceError {
    return new ServiceError(
        ServiceErrorCode.CONVERSION_SOURCES_INVALID,
        'One or more source listings cannot be converted',
        { reason },
        'CONVERSION_SOURCES_INVALID'
    );
}

/**
 * Why the state of a listing forbids the conversion, or `null` if it does not.
 *
 * @param listing - The listing to check.
 */
export function findStateProblem({
    deletedAt,
    publicationStatus
}: Pick<ListingSource, 'deletedAt' | 'publicationStatus'>):
    | 'DELETED'
    | 'MODERATED'
    | 'ARCHIVED'
    | null {
    if (deletedAt !== null) return 'DELETED';
    if (publicationStatus === PublicationStatusEnum.MODERATED) return 'MODERATED';
    if (publicationStatus === PublicationStatusEnum.ARCHIVED) return 'ARCHIVED';
    return null;
}

/**
 * Refuses a listing whose state forbids the conversion.
 *
 * @param listing - The listing to check.
 */
export function assertConvertibleState(listing: ListingSource): void {
    const problem = findStateProblem(listing);
    if (problem !== null) throw invalidSources(problem);
}
