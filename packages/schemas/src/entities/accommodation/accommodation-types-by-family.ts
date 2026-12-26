import type { AccommodationFamily } from '../../enums/accommodation-family.enum.js';
import { AccommodationTypeEnum } from '../../enums/accommodation-type.enum.js';

/**
 * Which accommodation classes each family accepts on creation or family change.
 *
 * Not a `CHECK` constraint: existing `SINGLE` listings of class `HOTEL`,
 * `MOTEL`, `RESORT` and the rest remain valid. The service applies this only
 * when the class actually changes, so a plain listing keeps its legacy class.
 *
 * `SINGLE` holds every class except the five sold per room or bed; `COMPLEX`
 * holds the three the owner rents as independent units (a bungalow is stored as
 * `CABIN` with `unit_noun = BUNGALOW`).
 */
export const ACCOMMODATION_TYPES_BY_FAMILY: Readonly<
    Record<AccommodationFamily, readonly AccommodationTypeEnum[]>
> = {
    SINGLE: [
        AccommodationTypeEnum.APARTMENT,
        AccommodationTypeEnum.HOUSE,
        AccommodationTypeEnum.COUNTRY_HOUSE,
        AccommodationTypeEnum.CABIN,
        AccommodationTypeEnum.CAMPING,
        AccommodationTypeEnum.ROOM,
        AccommodationTypeEnum.ESTANCIA,
        AccommodationTypeEnum.BED_AND_BREAKFAST
    ],
    COMPLEX: [
        AccommodationTypeEnum.CABIN,
        AccommodationTypeEnum.APARTMENT,
        AccommodationTypeEnum.HOUSE
    ],
    HOTEL: [
        AccommodationTypeEnum.HOTEL,
        AccommodationTypeEnum.HOSTEL,
        AccommodationTypeEnum.APART_HOTEL,
        AccommodationTypeEnum.MOTEL,
        AccommodationTypeEnum.RESORT
    ]
};
