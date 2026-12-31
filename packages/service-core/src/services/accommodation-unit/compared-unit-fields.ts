/**
 * What the comparison needs from the row of a complex or hotel (HOS-55).
 *
 * @module services/accommodation-unit/compared-unit-fields
 */
import type { accommodations } from '@repo/db';
import type { Accommodation, AccommodationComparisonItem } from '@repo/schemas';
import { readAccommodationFamily } from './accommodation-family';

/**
 * Reads the category, the word for the units and the capacity (of the largest unit) of a complex
 * or hotel. A common listing only has its capacity, and only beside a complex: a comparison of
 * common listings answers what it always did.
 *
 * @param input.accommodation - The stored listing
 * @param input.besideComplex - Whether the comparison has a complex or hotel
 * @returns The fields to spread over the compared item
 */
export function readComparedUnitFields({
    accommodation,
    besideComplex
}: {
    readonly accommodation: Accommodation;
    readonly besideComplex: boolean;
}): Pick<AccommodationComparisonItem, 'family' | 'unitNoun' | 'extraInfo'> {
    const family = readAccommodationFamily(accommodation);
    const capacity = accommodation.extraInfo?.capacity;
    const capacityFields = typeof capacity === 'number' ? { extraInfo: { capacity } } : {};
    if (family === 'SINGLE') return besideComplex ? capacityFields : {};
    // TYPE-WORKAROUND: the row carries `unitNoun`, which the entity schema does not declare yet.
    const { unitNoun } = accommodation as unknown as Partial<
        Pick<typeof accommodations.$inferSelect, 'unitNoun'>
    >;
    return { family, unitNoun, ...capacityFields };
}
