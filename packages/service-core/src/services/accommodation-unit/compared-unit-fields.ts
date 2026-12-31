/**
 * What the comparison needs from the row of a complex or hotel (HOS-55).
 *
 * @module services/accommodation-unit/compared-unit-fields
 */
import type { accommodations } from '@repo/db';
import type { Accommodation, AccommodationComparisonItem } from '@repo/schemas';
import { readAccommodationFamily } from './accommodation-family';

/**
 * Reads the category, the word for the units and the largest capacity of a complex or hotel.
 * A common listing has none of them, so that its compared item stays the one it had.
 *
 * @param input.accommodation - The stored listing
 * @returns The fields to spread over the compared item
 */
export function readComparedUnitFields({
    accommodation
}: {
    readonly accommodation: Accommodation;
}): Pick<AccommodationComparisonItem, 'family' | 'unitNoun' | 'extraInfo'> {
    const family = readAccommodationFamily(accommodation);
    if (family === 'SINGLE') return {};
    // TYPE-WORKAROUND: the row carries `unitNoun`, which the entity schema does not declare yet.
    const { unitNoun } = accommodation as unknown as Partial<
        Pick<typeof accommodations.$inferSelect, 'unitNoun'>
    >;
    const capacity = accommodation.extraInfo?.capacity;
    return {
        family,
        unitNoun,
        ...(typeof capacity === 'number' ? { extraInfo: { capacity } } : {})
    };
}
