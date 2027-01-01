/**
 * The only writer of the price, capacity, bedrooms, bathrooms and beds of a complex or hotel
 * (HOS-55). `scripts/check-unit-derived-writers.ts` keeps any other out.
 *
 * @module services/accommodation-unit/recompute-unit-derived-fields
 */
import { isDeepStrictEqual } from 'node:util';
import type { DrizzleClient } from '@repo/db';
import {
    accommodations,
    accommodationUnitGroupModel,
    accommodationUnitModel,
    eq,
    touristPriceAlertModel
} from '@repo/db';
import { PublicationStatusEnum, ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../types';
import { toPriceCentavos } from '../alert/price-centavos';
import { computeUnitDerivedFields, UNIT_DERIVED_EXTRA_INFO_KEYS } from './unit-derived-fields';

/**
 * Why the values are recomputed. A price edit and a composition change at once is `COMPOSITION`.
 */
export type UnitDerivedFieldsCause = 'PRICE_EDIT' | 'COMPOSITION';

/** Input of {@link recomputeUnitDerivedFields}. */
export interface RecomputeUnitDerivedFieldsInput {
    readonly accommodationId: string;
    /**
     * What the price alerts do when the "From" price changes: `PRICE_EDIT` leaves them, so the
     * drop is notified; `COMPOSITION` moves their base to the new price, so it is not.
     */
    readonly cause: UnitDerivedFieldsCause;
    /** The transaction of the change that made this necessary. */
    readonly tx: DrizzleClient;
}

/**
 * Recomputes and stores what a complex or hotel shows from its units. Does nothing on a `SINGLE`
 * listing, nor when the stored values are already right.
 *
 * On `COMPOSITION`, a "From" price (amount or currency) that changed also becomes the base of the
 * active alerts of the listing, in the same transaction. A listing left without a price keeps the
 * base it had.
 *
 * Locks the row of the listing. Lock order of the whole program: publication, listing, group,
 * units by `id`. A caller that locked a group must hold the listing already. The alerts are the last
 * rows written here.
 *
 * It does not go through `AccommodationModel.update`: that one MERGES `price` and `extraInfo` with
 * what is stored, so no key could be removed and the old extra charges of the price would survive.
 *
 * @param input - {@link RecomputeUnitDerivedFieldsInput}
 * @returns Whether anything was written
 * @throws {ServiceError} `NOT_FOUND` when the listing does not exist
 */
export async function recomputeUnitDerivedFields({
    accommodationId,
    cause,
    tx
}: RecomputeUnitDerivedFieldsInput): Promise<{ readonly changed: boolean }> {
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
    if (listing.family === 'SINGLE') return { changed: false };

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
        return { changed: false };
    }
    await tx
        .update(accommodations)
        .set({ price: derived.price, extraInfo, updatedAt: new Date() })
        .where(eq(accommodations.id, accommodationId));

    const { price } = derived;
    if (
        cause === 'COMPOSITION' &&
        price &&
        (price.price !== listing.price?.price || price.currency !== listing.price?.currency)
    ) {
        await touristPriceAlertModel.rebaseActiveAlerts(
            { accommodationId, basePriceCentavos: toPriceCentavos(price.price) },
            tx
        );
    }
    return { changed: true };
}
