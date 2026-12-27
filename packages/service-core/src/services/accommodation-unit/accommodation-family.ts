/**
 * The family of a stored listing (HOS-55).
 *
 * @module services/accommodation-unit/accommodation-family
 */
import type { accommodations } from '@repo/db';
import type { Accommodation, AccommodationFamily } from '@repo/schemas';

/**
 * Reads whether a stored listing is a common one, a complex or a hotel. A row read without the
 * column counts as a common listing.
 *
 * @param accommodation - The stored listing
 */
export function readAccommodationFamily(accommodation: Accommodation): AccommodationFamily {
    // TYPE-WORKAROUND: the row carries `family`, which the entity schema does not declare yet.
    const row = accommodation as unknown as Partial<
        Pick<typeof accommodations.$inferSelect, 'family'>
    >;
    return row.family ?? 'SINGLE';
}
