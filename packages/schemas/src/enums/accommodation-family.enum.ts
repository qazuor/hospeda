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
