/**
 * @file unit-listing.ts
 * @description Public payloads of a complex and a hostel (HOS-55), as the detail endpoint answers
 * them. Every one is parsed by the API's own schema, so a test cannot invent a field.
 */

import {
    type AccommodationPublicUnitFields,
    AccommodationPublicUnitFieldsSchema,
    type PublicCommonArea,
    type PublicUnitGroup
} from '@repo/schemas';

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** A group with everything loaded, changed by the given fields. */
export function unitGroup(changes: Partial<PublicUnitGroup> = {}): PublicUnitGroup {
    return {
        id: id(1),
        name: 'Cabaña Coral',
        nameI18n: null,
        description: 'Con deck y vista al río.',
        descriptionI18n: null,
        saleMode: 'UNIT',
        price: 70_000,
        currency: 'ARS' as PublicUnitGroup['currency'],
        capacity: 4,
        bedrooms: 2,
        bathrooms: 1,
        bathroomKind: 'PRIVATE',
        beds: [
            { kind: 'DOUBLE', count: 1 },
            { kind: 'SINGLE', count: 2 }
        ],
        areaM2: 45,
        operativeCount: 6,
        amenities: [{ amenityId: id(90), slug: 'air_conditioning', icon: null }],
        photos: [
            {
                url: 'https://photos.example.com/coral.jpg',
                caption: null,
                description: null,
                alt: null,
                attribution: null
            }
        ],
        ...changes
    };
}

/** A pool with hours that costs extra, changed by the given fields. */
export function commonArea(changes: Partial<PublicCommonArea> = {}): PublicCommonArea {
    return {
        id: id(50),
        kind: 'POOL',
        name: 'Pileta climatizada',
        nameI18n: null,
        description: 'Con solárium.',
        descriptionI18n: null,
        schedule: 'de 9 a 21',
        isPaidExtra: true,
        photos: [],
        ...changes
    };
}

/** A dorm of six beds, sold by the bed. */
export const DORM = unitGroup({
    id: id(3),
    name: 'Dormi mixto',
    description: null,
    saleMode: 'BED',
    price: 15_000,
    capacity: 6,
    bedrooms: 1,
    bathrooms: 0,
    bathroomKind: 'SHARED',
    beds: [{ kind: 'BUNK', count: 3 }],
    areaM2: null,
    operativeCount: 1,
    amenities: [],
    photos: []
});

/** The unit fields of a complex of cabins, changed by the given fields. */
export function complexUnits(
    changes: Partial<AccommodationPublicUnitFields> = {}
): AccommodationPublicUnitFields {
    const unitGroups = changes.unitGroups ?? [
        unitGroup(),
        unitGroup({
            id: id(2),
            name: 'Cabaña Loft',
            capacity: 2,
            bedrooms: 0,
            operativeCount: 2,
            price: 50_000
        })
    ];
    return AccommodationPublicUnitFieldsSchema.parse({
        family: 'COMPLEX',
        unitNoun: 'CABIN',
        unitCount: unitGroups.reduce((total, { operativeCount }) => total + operativeCount, 0),
        commonAreas: [commonArea()],
        ...changes,
        unitGroups
    });
}

/** The unit fields of a hostel with a dorm and three private rooms. */
export function hostelUnits(
    changes: Partial<AccommodationPublicUnitFields> = {}
): AccommodationPublicUnitFields {
    return complexUnits({
        family: 'HOTEL',
        unitNoun: 'ROOM',
        unitGroups: [
            DORM,
            unitGroup({
                id: id(4),
                name: 'Doble privada',
                capacity: 2,
                bedrooms: 1,
                operativeCount: 3
            })
        ],
        ...changes
    });
}
