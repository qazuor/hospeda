/** A conversion of three cabins of one owner, as the API answers it (HOS-55, U13.14). */
import { type ConversionPlan, ConversionPlanSchema } from '@repo/schemas';
import { readConversionFacts } from '@/features/accommodation-conversions/utils/conversion-facts';

/** A readable uuid: the same number is always the same id. */
export const uuid = (number: number): string =>
    `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;

export const TARGET = uuid(1);
export const SECOND = uuid(2);
export const THIRD = uuid(3);
export const CONVERSION = uuid(900);
export const CITY = uuid(800);

/** Amenities: everybody has the wifi, two have the grill and only the third one the pool. */
export const WIFI = uuid(701);
export const GRILL = uuid(702);
export const POOL = uuid(703);
export const VIEW = uuid(750);

/** The group, the unit and the photos of listing `n`. */
export const groupId = (number: number) => uuid(number * 10 + 1);
export const unitId = (number: number) => uuid(number * 10 + 2);
export const photoId = (number: number, order: number) => uuid(number * 100 + order);

const NAMES = ['', 'Cabaña Ceibo', 'Cabaña Timbó', 'Cabaña Sauce'];

const group = (number: number, overrides: object = {}) => ({
    id: groupId(number),
    sourceListingId: uuid(number),
    name: NAMES[number],
    saleMode: 'UNIT',
    priceMinor: number * 1_000_000,
    currency: 'ARS',
    capacity: number + 1,
    bedrooms: 1,
    bathrooms: 1,
    bathroomKind: 'PRIVATE',
    beds: [],
    areaM2: null,
    ...overrides
});

const unit = (number: number) => ({
    id: unitId(number),
    groupId: groupId(number),
    name: NAMES[number],
    sourceListingId: uuid(number)
});

/** The proposal for three common listings: photo 103 of the target was archived before. */
export const proposal = (third: object = {}): ConversionPlan =>
    ConversionPlanSchema.parse({
        family: 'COMPLEX',
        type: 'CABIN',
        unitNoun: 'CABIN',
        texts: { name: TARGET, summary: TARGET, description: TARGET },
        groups: [group(1), group(2), group(3, third)],
        units: [unit(1), unit(2), unit(3)],
        amenities: [
            { scope: 'ALL', amenityId: WIFI },
            { scope: 'UNIT', amenityId: GRILL, groupIds: [groupId(1), groupId(2)] },
            { scope: 'UNIT', amenityId: POOL, groupIds: [groupId(3)] }
        ],
        addedFeatureIds: [],
        photos: [
            { destination: 'GENERAL', photoId: photoId(1, 1) },
            { destination: 'GENERAL', photoId: photoId(1, 2) },
            { destination: 'ARCHIVED', photoId: photoId(1, 3) },
            { destination: 'GROUP', photoId: photoId(2, 1), groupId: groupId(2) },
            { destination: 'GROUP', photoId: photoId(3, 1), groupId: groupId(3) }
        ],
        coverPhotoId: photoId(1, 1),
        verifiedAddresses: [],
        priceCorrections: []
    });

/** The group a complex already has. */
export const EXISTING_GROUP = uuid(40);

/** The proposal to add listings 2 and 3 to a complex: nothing of the target is in it. */
export const proposalToExisting = (): ConversionPlan =>
    ConversionPlanSchema.parse({
        ...proposal(),
        groups: [group(2), group(3)],
        units: [unit(2), unit(3)],
        amenities: [
            { scope: 'UNIT', amenityId: GRILL, groupIds: [groupId(2)] },
            { scope: 'UNIT', amenityId: POOL, groupIds: [groupId(3)] }
        ],
        photos: [
            { destination: 'GROUP', photoId: photoId(2, 1), groupId: groupId(2) },
            { destination: 'GROUP', photoId: photoId(3, 1), groupId: groupId(3) }
        ],
        coverPhotoId: null
    });

export const factsOf = (plan: ConversionPlan, isExistingTarget = false) =>
    readConversionFacts({ proposal: plan, targetId: TARGET, isExistingTarget });

/** A conversion, as the detail route answers it. */
export const conversion = (overrides: object = {}) => ({
    id: CONVERSION,
    kind: 'MERGE',
    status: 'REQUESTED',
    ownerId: uuid(950),
    targetAccommodationId: TARGET,
    targetFamily: 'COMPLEX',
    note: null,
    planHash: null,
    preparedById: null,
    preparedAt: null,
    acceptedAt: null,
    appliedById: null,
    appliedAt: null,
    createdById: null,
    createdAt: '2026-12-20T10:00:00.000Z',
    updatedAt: '2026-12-20T10:00:00.000Z',
    listings: [1, 2, 3].map((number) => ({
        id: uuid(number),
        name: NAMES[number],
        slug: `cabin-${number}`,
        family: 'SINGLE',
        publicationStatus: 'PUBLISHED',
        isTarget: number === 1
    })),
    plan: null,
    proposal: proposal(),
    result: null,
    ...overrides
});
