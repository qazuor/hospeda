/** HOS-55 U13.6 — what a conversion plan must say by itself. */
import { describe, expect, it } from 'vitest';
import {
    type ConversionPlan,
    ConversionPlanSchema,
    SaveConversionPlanInputSchema
} from '../../../src/entities/accommodation-conversion/index.js';
import { PriceCurrencyEnum } from '../../../src/enums/currency.enum.js';

const uuid = (number: number) => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
const [target, origin, groupA, groupB, unitA, unitB, cover, other, amenity] = Array.from(
    { length: 9 },
    (_, index) => uuid(index + 1)
) as [string, string, string, string, string, string, string, string, string];

const group = (id: string, sourceListingId: string): ConversionPlan['groups'][number] => ({
    id,
    sourceListingId,
    name: 'Cabin',
    saleMode: 'UNIT',
    priceMinor: 100_000,
    currency: PriceCurrencyEnum.ARS,
    capacity: 4,
    bedrooms: 1,
    bathrooms: 1,
    bathroomKind: 'PRIVATE',
    beds: [],
    areaM2: null
});
const unit = (id: string, groupId: string, name: string, sourceListingId: string | null) => ({
    id,
    groupId,
    name,
    sourceListingId
});

const plan = {
    family: 'COMPLEX',
    type: 'CABIN',
    unitNoun: 'CABIN',
    texts: { name: target, summary: target, description: origin },
    groups: [group(groupA, target), group(groupB, origin)],
    units: [unit(unitA, groupA, 'One', target), unit(unitB, groupB, 'Two', origin)],
    amenities: [{ scope: 'UNIT', amenityId: amenity, groupIds: [groupA] }],
    addedFeatureIds: [uuid(60)],
    photos: [
        { destination: 'GENERAL', photoId: cover },
        { destination: 'GROUP', photoId: other, groupId: groupB }
    ],
    coverPhotoId: cover,
    verifiedAddresses: [],
    priceCorrections: []
} as ConversionPlan;

const address = {
    listingId: origin,
    street: 'Street',
    number: '1',
    destinationId: uuid(50),
    reason: 'Seen on the map'
};
const [first, second] = plan.groups as [ConversionPlan['groups'][number], never];
const [one, two] = plan.units as [ConversionPlan['units'][number], ConversionPlan['units'][number]];

describe('ConversionPlanSchema', () => {
    it('accepts a plan whose references resolve', () => {
        expect(ConversionPlanSchema.parse(plan)).toEqual(plan);
    });

    it('accepts one group with several units, and units the admin adds', () => {
        const result = ConversionPlanSchema.safeParse({
            ...plan,
            groups: [first],
            units: [
                one,
                { ...two, groupId: groupA },
                unit(uuid(20), groupA, 'Three', null),
                unit(uuid(21), groupA, 'Four', null)
            ],
            photos: [{ destination: 'GENERAL', photoId: cover }]
        });
        expect(result.error?.issues).toBeUndefined();
    });

    it('accepts origins that join groups the target already has, with no new group', () => {
        const result = ConversionPlanSchema.safeParse({
            ...plan,
            groups: [],
            existingGroupIds: [uuid(70)],
            units: [unit(unitB, uuid(70), 'Two', origin)],
            amenities: [],
            photos: [{ destination: 'GENERAL', photoId: other }],
            coverPhotoId: null
        });
        expect(result.error?.issues).toBeUndefined();
    });

    it.each<[string, Record<string, unknown>, string]>([
        [
            'an existing group named twice',
            { existingGroupIds: [uuid(70), uuid(70)] },
            'existingGroupIds.1'
        ],
        ['a new group that exists already', { existingGroupIds: [groupA] }, 'existingGroupIds.0'],
        [
            'a photo in an existing group',
            {
                existingGroupIds: [uuid(70)],
                photos: [
                    plan.photos[0],
                    { destination: 'GROUP', photoId: other, groupId: uuid(70) }
                ]
            },
            'photos.1.groupId'
        ],
        [
            'an amenity in an existing group',
            {
                existingGroupIds: [uuid(70)],
                amenities: [{ scope: 'UNIT', amenityId: amenity, groupIds: [uuid(70)] }]
            },
            'amenities.0.groupIds.0'
        ],
        ['a class of another category', { type: 'HOSTEL' }, 'type'],
        ['a repeated group', { groups: [first, { ...first }, second] }, 'groups.1.id'],
        [
            'a repeated unit',
            { units: [one, two, { ...two, name: 'Three', sourceListingId: null }] },
            'units.2.id'
        ],
        [
            'two units with the same name',
            { units: [one, { ...two, name: ' ONE ' }] },
            'units.1.name'
        ],
        [
            'a listing in two units',
            { units: [one, two, unit(uuid(20), groupA, 'Three', origin)] },
            'units.2.sourceListingId'
        ],
        [
            'a repeated amenity',
            { amenities: [...plan.amenities, { scope: 'ALL', amenityId: amenity }] },
            'amenities.1.amenityId'
        ],
        ['a feature added twice', { addedFeatureIds: [uuid(60), uuid(60)] }, 'addedFeatureIds.1'],
        [
            'a photo in two places',
            { photos: [...plan.photos, { destination: 'ARCHIVED', photoId: other }] },
            'photos.2.photoId'
        ],
        [
            'two addresses of a listing',
            { verifiedAddresses: [address, address] },
            'verifiedAddresses.1.listingId'
        ],
        [
            'a unit in an unknown group',
            { units: [one, two, unit(uuid(20), uuid(99), 'Three', null)] },
            'units.2.groupId'
        ],
        [
            'a group without units',
            { groups: [...plan.groups, group(uuid(99), target)] },
            'groups.2.sourceListingId'
        ],
        [
            'group data from a listing of another group',
            { groups: [{ ...first, sourceListingId: origin }, second] },
            'groups.0.sourceListingId'
        ],
        [
            'an amenity of an unknown group',
            { amenities: [{ scope: 'UNIT', amenityId: amenity, groupIds: [uuid(99)] }] },
            'amenities.0.groupIds.0'
        ],
        [
            'an amenity of no group',
            { amenities: [{ scope: 'UNIT', amenityId: amenity, groupIds: [] }] },
            'amenities.0.groupIds'
        ],
        [
            'a photo of an unknown group',
            {
                photos: [
                    plan.photos[0],
                    { destination: 'GROUP', photoId: other, groupId: uuid(99) }
                ]
            },
            'photos.1.groupId'
        ],
        ['a cover that is of a group', { coverPhotoId: other }, 'coverPhotoId'],
        ['a cover the plan does not have', { coverPhotoId: uuid(99) }, 'coverPhotoId'],
        [
            'beds sold in a complex',
            { groups: [{ ...first, saleMode: 'BED' }, second] },
            'groups.0.saleMode'
        ],
        [
            'a shared bathroom with its own bathrooms',
            { groups: [{ ...first, bathroomKind: 'SHARED' }, second] },
            'groups.0.bathrooms'
        ],
        [
            'a price of zero',
            { groups: [{ ...first, priceMinor: 0 }, second] },
            'groups.0.priceMinor'
        ],
        [
            'an address without a reason',
            { verifiedAddresses: [{ ...address, reason: ' ' }] },
            'verifiedAddresses.0.reason'
        ]
    ])('refuses %s', (_case, change, path) => {
        const result = ConversionPlanSchema.safeParse({ ...plan, ...change });
        expect(result.error?.issues.map((issue) => issue.path.join('.'))).toEqual([path]);
    });

    it('refuses a hash sent with the plan', () => {
        expect(SaveConversionPlanInputSchema.safeParse({ plan }).success).toBe(true);
        expect(SaveConversionPlanInputSchema.safeParse({ plan, planHash: 'x' }).success).toBe(
            false
        );
    });
});
