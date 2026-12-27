/**
 * The only writer of the price, capacity, bedrooms, bathrooms and beds of a complex or hotel
 * (HOS-55). `scripts/check-unit-derived-writers.ts` keeps any other out.
 *
 * @module services/accommodation-unit/recompute-unit-derived-fields
 */
import { isDeepStrictEqual } from 'node:util';
import type { DrizzleClient } from '@repo/db';
import { accommodations, accommodationUnitGroupModel, accommodationUnitModel, eq } from '@repo/db';
import { PublicationStatusEnum, ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../types';
import { computeUnitDerivedFields, UNIT_DERIVED_EXTRA_INFO_KEYS } from './unit-derived-fields';

/**
 * Why the values are recomputed. A price edit and a composition change at once is `COMPOSITION`.
 */
export type UnitDerivedFieldsCause = 'PRICE_EDIT' | 'COMPOSITION';

/** Input of {@link recomputeUnitDerivedFields}. */
export interface RecomputeUnitDerivedFieldsInput {
    readonly accommodationId: string;
    /** Accepted and without effect yet: the price alerts will read it (U11.6). */
    readonly cause: UnitDerivedFieldsCause;
    /** The transaction of the change that made this necessary. */
    readonly tx: DrizzleClient;
}

/**
 * Recomputes and stores what a complex or hotel shows from its units. Does nothing on a `SINGLE`
 * listing, nor when the stored values are already right.
 *
 * Locks the row of the listing. Lock order of the whole program: publication, listing, group,
 * units by `id`. A caller that locked a group must hold the listing already.
 *
 * It does not go through `AccommodationModel.update`: that one MERGES `price` and `extraInfo` with
 * what is stored, so no key could be removed and the old extra charges of the price would survive.
 *
 * @param input - {@link RecomputeUnitDerivedFieldsInput}
 * @throws {ServiceError} `NOT_FOUND` when the listing does not exist
 */
export async function recomputeUnitDerivedFields({
    accommodationId,
    tx
}: RecomputeUnitDerivedFieldsInput): Promise<void> {
    const [listing] = await tx
        .select({
            family: accommodations.family,
            publicationStatus: accommodations.publicationStatus,
            price: accommodations.price,
            extraInfo: accommodations.extraInfo
        })
        .from(accommodations)
        .where(eq(accommodations.id, accommodationId))
        .for('update');
    if (!listing) {
        throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Accommodation not found');
    }
    if (listing.family === 'SINGLE') return;

    // Read AFTER the lock: a recompute that waited for another one sees what it committed.
    const groups = await accommodationUnitGroupModel.findByAccommodation({ accommodationId, tx });
    const units = await accommodationUnitModel.findByAccommodation({ accommodationId, tx });
    const derived = computeUnitDerivedFields({
        groups: groups.map((group) => ({
            ...group,
            units: units.filter((unit) => unit.unitGroupId === group.id)
        })),
        isPublished: listing.publicationStatus === PublicationStatusEnum.PUBLISHED
    });

    const derivedKeys: readonly string[] = UNIT_DERIVED_EXTRA_INFO_KEYS;
    const extraInfo: Record<string, unknown> = {
        ...Object.fromEntries(
            Object.entries(listing.extraInfo ?? {}).filter(([key]) => !derivedKeys.includes(key))
        ),
        ...derived.extraInfo
    };
    if (
        isDeepStrictEqual(listing.price, derived.price) &&
        isDeepStrictEqual(listing.extraInfo ?? {}, extraInfo)
    ) {
        return;
    }
    await tx
        .update(accommodations)
        .set({ price: derived.price, extraInfo, updatedAt: new Date() })
        .where(eq(accommodations.id, accommodationId));
}
