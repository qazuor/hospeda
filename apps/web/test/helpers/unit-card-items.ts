/**
 * @file unit-card-items.ts
 * @description List items as `GET /public/accommodations` answers them (HOS-55): a common listing,
 * a complex and a hostel. The unit fields are parsed by the API's own schema, so a test cannot
 * invent one.
 */

import { AccommodationPublicListItemSchema } from '@repo/schemas';

const UnitFieldsSchema = AccommodationPublicListItemSchema.pick({
    family: true,
    unitNoun: true,
    unitCount: true,
    unitGroupSummaries: true,
    fromPriceSaleMode: true,
    matchedPlaces: true
});

/** A common listing: the API leaves every unit field out. */
export const COMMON_ITEM = {
    id: 'common-1',
    slug: 'casa-del-rio',
    name: 'Casa del Río',
    summary: 'Una casa frente al río.',
    type: 'HOUSE',
    averageRating: 4.5,
    reviewsCount: 12,
    isFeatured: true,
    isVerified: true,
    createdAt: '2020-01-01T00:00:00.000Z',
    price: { price: 80_000, currency: 'ARS' },
    extraInfo: { capacity: 4, bedrooms: 2, bathrooms: 1 },
    location: { state: 'Entre Ríos' },
    cityDestination: { name: 'Colón', slug: 'colon', path: '/argentina/entre-rios/colon' },
    approximateLocation: { lat: -32.2, lng: -58.1, radiusMeters: 400 },
    amenities: [{ amenity: { slug: 'wifi', name: 'Wifi', icon: 'wifi', displayWeight: 90 } }],
    media: { gallery: [{ url: 'https://photos.example.com/a.jpg' }] }
} as const satisfies Record<string, unknown>;

/** The complex of AC-11.12: 12 cabins for 4 people. */
export function complexItem(changes: Record<string, unknown> = {}): Record<string, unknown> {
    const {
        family,
        unitNoun,
        unitCount,
        unitGroupSummaries,
        fromPriceSaleMode,
        matchedPlaces,
        ...rest
    } = {
        family: 'COMPLEX',
        unitNoun: 'CABIN',
        unitCount: 12,
        unitGroupSummaries: [
            { name: 'Loft para 2', price: 70_000, saleMode: 'UNIT' },
            { name: 'Cabaña para 4', price: 95_000, saleMode: 'UNIT' },
            { name: 'Cabaña con deck', price: 130_000, saleMode: 'UNIT' }
        ],
        fromPriceSaleMode: 'UNIT',
        matchedPlaces: 48,
        ...changes
    } as Record<string, unknown>;
    return {
        ...COMMON_ITEM,
        id: 'complex-1',
        slug: 'cabanas-del-arroyo',
        name: 'Cabañas del Arroyo',
        type: 'CABIN',
        price: { price: 70_000, currency: 'ARS' },
        ...rest,
        ...UnitFieldsSchema.parse({
            family,
            unitNoun,
            unitCount,
            unitGroupSummaries,
            fromPriceSaleMode,
            matchedPlaces
        })
    };
}

/** A hostel whose cheapest place is a bed in a dorm that the card does not list. */
export function hostelItem(changes: Record<string, unknown> = {}): Record<string, unknown> {
    return complexItem({
        family: 'HOTEL',
        type: 'HOSTEL',
        name: 'Hostel del Puerto',
        unitNoun: 'ROOM',
        unitCount: 5,
        unitGroupSummaries: [
            { name: 'Doble con baño', price: 60_000, saleMode: 'UNIT' },
            { name: 'Dormi mixto', price: 20_000, saleMode: 'BED' },
            { name: 'Triple', price: null, saleMode: 'UNIT' }
        ],
        fromPriceSaleMode: 'BED',
        price: { price: 18_000, currency: 'ARS' },
        matchedPlaces: 22,
        ...changes
    });
}
