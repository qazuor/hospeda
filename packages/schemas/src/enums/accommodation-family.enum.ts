/**
 * Families of accommodation (HOS-55): a plain listing (`SINGLE`), a complex of
 * independent units (`COMPLEX`) or a hotel sold by room (`HOTEL`).
 *
 * The closed list behind `plan.family`. A family only groups and displays: it
 * never authorizes anything, the limits of the plan do.
 */
export const ACCOMMODATION_FAMILIES = ['SINGLE', 'COMPLEX', 'HOTEL'] as const;

/** One member of {@link ACCOMMODATION_FAMILIES}. */
export type AccommodationFamily = (typeof ACCOMMODATION_FAMILIES)[number];

/**
 * What a search may ask about the family: common listings only (`SINGLE`), or
 * complexes and hotels only (`MULTI`). Absent means every family. It is not the
 * family of a listing: no row holds `MULTI`.
 */
export const ACCOMMODATION_FAMILY_FILTERS = ['SINGLE', 'MULTI'] as const;

/** One member of {@link ACCOMMODATION_FAMILY_FILTERS}. */
export type AccommodationFamilyFilter = (typeof ACCOMMODATION_FAMILY_FILTERS)[number];
