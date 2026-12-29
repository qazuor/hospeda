/**
 * HOS-55 U9.1: the public detail declares the units, and nothing internal of them survives it. The
 * lists and the nested card do not carry them.
 */
import { describe, expect, it } from 'vitest';
import {
    AccommodationPublicCardSchema,
    AccommodationPublicDetailSchema,
    AccommodationPublicListItemSchema,
    AccommodationPublicSchema,
    AccommodationPublicUnitFieldsSchema
} from '../../../src/entities/accommodation/accommodation.access.schema.js';

const ID = '11111111-1111-4111-8111-111111111111';
const PHOTO = {
    url: 'https://example.com/a.jpg',
    caption: null,
    description: null,
    alt: null,
    attribution: null
};
const GROUP = {
    id: ID,
    name: 'Cabaña',
    nameI18n: null,
    description: null,
    descriptionI18n: null,
    saleMode: 'UNIT',
    price: 50_000,
    currency: 'ARS',
    capacity: 4,
    bedrooms: 1,
    bathrooms: 0,
    bathroomKind: 'SHARED',
    beds: [{ kind: 'DOUBLE', count: 1 }],
    areaM2: null,
    operativeCount: 5,
    amenities: [{ amenityId: ID, slug: 'wifi', icon: null }],
    photos: [PHOTO]
};
const AREA = {
    id: ID,
    kind: 'POOL',
    name: 'Pileta',
    nameI18n: null,
    description: null,
    descriptionI18n: null,
    schedule: null,
    isPaidExtra: false,
    photos: [PHOTO]
};
const FIELDS = {
    family: 'COMPLEX',
    unitNoun: 'CABIN',
    unitCount: 5,
    unitGroups: [GROUP],
    commonAreas: [AREA]
};

describe('AccommodationPublicUnitFieldsSchema (HOS-55)', () => {
    it('keeps every public field', () => {
        expect(AccommodationPublicUnitFieldsSchema.parse(FIELDS)).toStrictEqual(FIELDS);
    });

    it('drops the internal fields of a group, an area and a photo', () => {
        const photo = { ...PHOTO, id: ID, publicId: 'x', moderationState: 'APPROVED' };
        const parsed = AccommodationPublicUnitFieldsSchema.parse({
            ...FIELDS,
            plannedUnitCount: 9,
            unitGroups: [{ ...GROUP, version: 3, units: [{ id: ID }], photos: [photo] }],
            commonAreas: [{ ...AREA, createdById: ID, photos: [photo] }]
        });

        expect(parsed).toStrictEqual(FIELDS);
    });

    it('refuses a group without operative units', () => {
        const unitGroups = [{ ...GROUP, operativeCount: 0 }];
        expect(
            AccommodationPublicUnitFieldsSchema.safeParse({ ...FIELDS, unitGroups }).success
        ).toBe(false);
    });
});

describe('who declares the units', () => {
    it('only the detail does, and it requires the five fields', () => {
        const fields = Object.keys(FIELDS);
        const { shape } = AccommodationPublicDetailSchema;

        for (const field of fields) {
            expect(shape[field as keyof typeof shape].safeParse(undefined).success).toBe(false);
            expect(Object.keys(AccommodationPublicSchema.shape)).not.toContain(field);
            expect(Object.keys(AccommodationPublicCardSchema.shape)).not.toContain(field);
        }
        const listed = Object.keys(AccommodationPublicListItemSchema.shape);
        expect(listed).not.toContain('unitGroups');
        expect(listed).not.toContain('commonAreas');
    });
});
