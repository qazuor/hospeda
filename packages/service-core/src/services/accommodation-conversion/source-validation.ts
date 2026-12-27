/**
 * Reading and validating the listings that take part in a conversion (HOS-55, U13.5).
 *
 * @module services/accommodation-conversion/source-validation
 */

import { accommodations, type DrizzleClient, inArray } from '@repo/db';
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
 * Reads the columns of the requested listings in one query.
 *
 * @param db - The transaction client.
 * @param ids - The listing ids (deduplicated by the caller).
 */
export async function readListings(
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
        .where(inArray(accommodations.id, [...ids]));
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
 * Refuses a listing whose state forbids the conversion.
 *
 * @param listing - The listing to check.
 */
export function assertConvertibleState(listing: ListingSource): void {
    if (listing.deletedAt !== null) {
        throw invalidSources('DELETED');
    }
    if (listing.publicationStatus === PublicationStatusEnum.MODERATED) {
        throw invalidSources('MODERATED');
    }
    if (listing.publicationStatus === PublicationStatusEnum.ARCHIVED) {
        throw invalidSources('ARCHIVED');
    }
}
