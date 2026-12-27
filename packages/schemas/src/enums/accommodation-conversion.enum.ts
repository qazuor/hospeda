/**
 * Closed lists of the conversion of listings into a complex or hotel (HOS-55).
 *
 * They are the source of the `CHECK` constraints of `accommodation_conversion`.
 *
 * @module enums/accommodation-conversion
 */

/** `CONVERT` turns one listing into a multi-unit one; `MERGE` joins several into one. */
export const ACCOMMODATION_CONVERSION_KINDS = ['CONVERT', 'MERGE'] as const;

/** One member of {@link ACCOMMODATION_CONVERSION_KINDS}. */
export type AccommodationConversionKind = (typeof ACCOMMODATION_CONVERSION_KINDS)[number];

/** The families a listing can be converted to. */
export const ACCOMMODATION_CONVERSION_TARGET_FAMILIES = ['COMPLEX', 'HOTEL'] as const;

/** One member of {@link ACCOMMODATION_CONVERSION_TARGET_FAMILIES}. */
export type AccommodationConversionTargetFamily =
    (typeof ACCOMMODATION_CONVERSION_TARGET_FAMILIES)[number];

/** Lifecycle of a conversion. */
export const ACCOMMODATION_CONVERSION_STATUSES = [
    'REQUESTED',
    'PREPARED',
    'SENT',
    'ACCEPTED',
    'APPLIED',
    'DECLINED',
    'CANCELLED'
] as const;

/** One member of {@link ACCOMMODATION_CONVERSION_STATUSES}. */
export type AccommodationConversionStatus = (typeof ACCOMMODATION_CONVERSION_STATUSES)[number];

/** The statuses of a conversion still in progress: a listing can be in only one. */
export const ACCOMMODATION_CONVERSION_OPEN_STATUSES = [
    'REQUESTED',
    'PREPARED',
    'SENT',
    'ACCEPTED'
] as const satisfies readonly AccommodationConversionStatus[];
