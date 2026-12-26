import { describe, expect, it } from 'vitest';
import { ACCOMMODATION_TYPES_BY_FAMILY } from '../../../src/entities/accommodation/accommodation-types-by-family.js';
import { AccommodationTypeEnum } from '../../../src/enums/accommodation-type.enum.js';

describe('ACCOMMODATION_TYPES_BY_FAMILY', () => {
    it('holds HOTEL, HOSTEL, APART_HOTEL, MOTEL and RESORT in HOTEL', () => {
        expect(ACCOMMODATION_TYPES_BY_FAMILY.HOTEL).toEqual([
            AccommodationTypeEnum.HOTEL,
            AccommodationTypeEnum.HOSTEL,
            AccommodationTypeEnum.APART_HOTEL,
            AccommodationTypeEnum.MOTEL,
            AccommodationTypeEnum.RESORT
        ]);
    });

    it('holds CABIN, APARTMENT and HOUSE in COMPLEX', () => {
        expect(ACCOMMODATION_TYPES_BY_FAMILY.COMPLEX).toEqual([
            AccommodationTypeEnum.CABIN,
            AccommodationTypeEnum.APARTMENT,
            AccommodationTypeEnum.HOUSE
        ]);
    });

    it('assigns every AccommodationTypeEnum to at least one family', () => {
        const assigned = new Set<AccommodationTypeEnum>();
        for (const family of Object.values(ACCOMMODATION_TYPES_BY_FAMILY)) {
            for (const type of family) {
                assigned.add(type);
            }
        }
        const orphans = Object.values(AccommodationTypeEnum).filter((type) => !assigned.has(type));
        expect(orphans).toEqual([]);
    });

    it('keeps the five classes that are neither COMPLEX nor HOTEL in SINGLE', () => {
        const complexOrHotel = new Set<AccommodationTypeEnum>([
            ...ACCOMMODATION_TYPES_BY_FAMILY.COMPLEX,
            ...ACCOMMODATION_TYPES_BY_FAMILY.HOTEL
        ]);
        const onlySingle = Object.values(AccommodationTypeEnum).filter(
            (type) => !complexOrHotel.has(type)
        );
        expect(onlySingle).toEqual([
            AccommodationTypeEnum.COUNTRY_HOUSE,
            AccommodationTypeEnum.CAMPING,
            AccommodationTypeEnum.ROOM,
            AccommodationTypeEnum.ESTANCIA,
            AccommodationTypeEnum.BED_AND_BREAKFAST
        ]);
        for (const type of onlySingle) {
            expect(ACCOMMODATION_TYPES_BY_FAMILY.SINGLE).toContain(type);
        }
    });

    it('keeps BED_AND_BREAKFAST and ROOM in SINGLE', () => {
        expect(ACCOMMODATION_TYPES_BY_FAMILY.SINGLE).toContain(
            AccommodationTypeEnum.BED_AND_BREAKFAST
        );
        expect(ACCOMMODATION_TYPES_BY_FAMILY.SINGLE).toContain(AccommodationTypeEnum.ROOM);
    });

    it('keeps the five hotel classes out of SINGLE', () => {
        for (const type of ACCOMMODATION_TYPES_BY_FAMILY.HOTEL) {
            expect(
                ACCOMMODATION_TYPES_BY_FAMILY.SINGLE,
                `${type} must not be in SINGLE`
            ).not.toContain(type);
        }
    });
});
