/** HOS-55 U13.12 — what joining listings to a complex that already exists proposes and promises. */
import { type ConversionPlan, UNLIMITED_LIMIT_VALUE } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    type BuildConversionPreviewInput,
    buildConversionPreview,
    buildConversionProposal,
    type ConversionListing,
    type ConversionSource,
    findConversionImpediments,
    findConversionPlanProblems
} from '../../../src/services/accommodation-conversion';
import { placeConversionPhotos } from '../../../src/services/accommodation-conversion/photo-placement';
import {
    complex,
    countingIds,
    day,
    existingGroup,
    existingUnit,
    listing,
    photo,
    sourceOf,
    uuid
} from './conversion.fixtures';

const planOf = (source: ConversionSource): ConversionPlan =>
    buildConversionProposal({ source, family: 'HOTEL', newId: countingIds() });

/** The plan with listing 2 in the group the complex has, and its photos in the general gallery. */
const joining = (source: ConversionSource): ConversionPlan => {
    const plan = planOf(source);
    const groupId = plan.groups.find(({ sourceListingId }) => sourceListingId === uuid(2))?.id;
    return {
        ...plan,
        groups: plan.groups.filter(({ id }) => id !== groupId),
        existingGroupIds: [uuid(40)],
        units: plan.units.map((unit) =>
            unit.groupId === groupId ? { ...unit, groupId: uuid(40) } : unit
        ),
        amenities: plan.amenities.flatMap((amenity): ConversionPlan['amenities'] => {
            if (amenity.scope === 'ALL') return [amenity];
            const groupIds = amenity.groupIds.filter((id) => id !== groupId);
            return groupIds.length > 0 ? [{ ...amenity, groupIds }] : [];
        }),
        photos: plan.photos.map((item) =>
            item.destination === 'GROUP' && item.groupId === groupId
                ? { destination: 'GENERAL', photoId: item.photoId }
                : item
        )
    };
};
const reasonsOf = (source: ConversionSource, plan: ConversionPlan) =>
    findConversionPlanProblems({ source, plan }).map(({ reason }) => reason);
const preview = (
    source: ConversionSource,
    { plan = planOf(source), ...rest }: Partial<BuildConversionPreviewInput> = {}
) => buildConversionPreview({ source, plan, maxUnits: 10, unitsInUse: 0, ...rest });
const statusesOf = (...args: Parameters<typeof preview>) =>
    preview(...args).plan.units.map(({ status }) => status);

describe('the proposal', () => {
    const source = sourceOf([
        complex({ amenityIds: [uuid(700)], units: [existingUnit(41, 40, { name: 'cabin 2' })] }),
        listing(2, { amenityIds: [uuid(700), uuid(701)] }),
        listing(3, { amenityIds: [uuid(701)], price: null })
    ]);
    const plan = planOf(source);

    it('only adds: a group and a unit per origin, and nothing of the target', () => {
        expect(plan).toMatchObject({
            family: 'COMPLEX',
            type: 'CABIN',
            unitNoun: 'CABIN',
            texts: { name: uuid(1), summary: uuid(1), description: uuid(1) },
            addedFeatureIds: [],
            coverPhotoId: null
        });
        expect(plan.groups.map(({ sourceListingId }) => sourceListingId)).toEqual([
            uuid(2),
            uuid(3)
        ]);
        expect(plan.units.map(({ sourceListingId }) => sourceListingId)).toEqual([
            uuid(2),
            uuid(3)
        ]);
        expect(plan.photos.map(({ photoId }) => photoId)).toEqual([201, 202, 301, 302].map(uuid));
        expect(findConversionPlanProblems({ source, plan })).toEqual([]);
    });

    it('takes another name when the complex has a unit called the same', () => {
        expect(plan.units.map(({ name }) => name)).toEqual(['Cabin 2 2', 'Cabin 3']);
    });

    it('makes no amenity of everybody, and leaves out the ones the complex offers', () => {
        expect(plan.amenities).toEqual([
            {
                scope: 'UNIT',
                amenityId: uuid(701),
                groupIds: plan.groups.map(({ id }) => id)
            }
        ]);
    });
});

describe('the plan', () => {
    const source = sourceOf([
        complex({ featureIds: [uuid(750)] }),
        listing(2, { amenityIds: [uuid(701)], featureIds: [uuid(751)] })
    ]);
    const plan = planOf(source);
    const [unit] = plan.units as [ConversionPlan['units'][number]];

    it('may join a group the complex has, without the amenities of the origin', () => {
        expect(findConversionPlanProblems({ source, plan: joining(source) })).toEqual([]);
        expect(preview(source, { plan: joining(source) }).lost.amenityIds).toEqual([uuid(701)]);
        expect(preview(source).lost.amenityIds).toEqual([]);
    });

    it.each<[string, Partial<ConversionPlan>, string[]]>([
        ['another category', { family: 'HOTEL' }, ['TARGET_CHANGED']],
        ['another class', { type: 'HOUSE' as never }, ['TARGET_CHANGED']],
        ['another word for the units', { unitNoun: 'ROOM' }, ['TARGET_CHANGED']],
        [
            'a text of an origin',
            { texts: { name: uuid(2), summary: uuid(1), description: uuid(1) } },
            ['TARGET_CHANGED']
        ],
        ['another cover', { coverPhotoId: uuid(201) }, ['TARGET_CHANGED']],
        ['a feature', { addedFeatureIds: [uuid(751)] }, ['TARGET_CHANGED']],
        [
            'an amenity of everybody',
            { amenities: [{ scope: 'ALL', amenityId: uuid(701) }] },
            ['TARGET_CHANGED']
        ],
        [
            'a unit of the target',
            { units: [unit, { ...unit, id: uuid(9), name: 'X', sourceListingId: uuid(1) }] },
            ['UNKNOWN_LISTING']
        ],
        [
            'a unit of nobody',
            { units: [unit, { ...unit, id: uuid(9), name: 'X', sourceListingId: null }] },
            ['UNIT_WITHOUT_LISTING']
        ],
        [
            'a photo of the target',
            { photos: [...plan.photos, { destination: 'ARCHIVED', photoId: uuid(102) }] },
            ['UNKNOWN_PHOTO']
        ],
        [
            'a price for the target',
            {
                priceCorrections: [
                    {
                        listingId: uuid(1),
                        priceMinor: 100,
                        currency: 'ARS' as never,
                        reason: 'Asked'
                    }
                ]
            },
            ['UNKNOWN_LISTING']
        ],
        ['a group of another listing', { existingGroupIds: [uuid(99)] }, ['UNKNOWN_GROUP']],
        ['a repeated name', { units: [{ ...unit, name: ' unit 41 ' }] }, ['REPEATED_UNIT_NAME']]
    ])('cannot bring %s', (_what, change, reasons) => {
        expect(reasonsOf(source, { ...plan, ...change })).toEqual(reasons);
    });

    it('counts the groups and units the complex has in the 50 and 300 a listing takes', () => {
        const many = (length: number, first: number) =>
            Array.from({ length }, (_, index) => first + index);
        const full = sourceOf([
            complex({
                groups: many(50, 1000).map((number) => existingGroup(number)),
                units: many(300, 2000).map((number) => existingUnit(number, 1000))
            }),
            listing(2)
        ]);
        expect(reasonsOf(full, planOf(full))).toEqual(['TOO_MANY_GROUPS', 'TOO_MANY_UNITS']);
    });

    it('has no group to join in a common listing', () => {
        const common = sourceOf([listing(1), listing(2)]);
        const invalid = { ...planOf(common), existingGroupIds: [uuid(40)] as never };
        expect(reasonsOf(common, invalid)).toContain('UNKNOWN_GROUP');
    });
});

describe('the photos', () => {
    const source = sourceOf([complex(), listing(2)]);
    const place = (gallery?: number) =>
        placeConversionPhotos({
            source,
            plan: joining(source),
            ...(gallery ? { caps: { gallery, unitGroup: 5 } } : {})
        }).map(({ photo: { id }, isArchived, sortOrder }) => [
            Number(id.slice(-3)),
            isArchived ? 'archived' : sortOrder
        ]);

    it('of the origins go after the ones the gallery has, which are not placed', () => {
        expect(place()).toEqual([
            [201, 8],
            [202, 9]
        ]);
    });

    it('only take the room that is left; the cover of the complex takes none', () => {
        expect(place(2)).toEqual([
            [201, 8],
            [202, 'archived']
        ]);
    });
});

describe('the preview', () => {
    it('shows the units there are and the new ones, with the price of all', () => {
        const source = sourceOf([complex(), listing(2)]);
        const result = preview(source);
        expect(result.stays).toMatchObject({
            family: 'COMPLEX',
            coverPhotoId: uuid(101),
            priceFrom: { price: 2000, currency: 'ARS' }
        });
        expect(result.stays.groups.map(({ name, unitCount }) => [name, unitCount])).toEqual([
            ['Group 40', 2],
            ['Cabin 2', 1]
        ]);
        expect(result.plan).toMatchObject({ unitsInUse: 2, storedUnitIds: [] });
        expect(result.plan.units).toHaveLength(1);
        expect(result.notices).toEqual([]);
        expect(result.impediments).toEqual([]);
    });

    it('joining a group does not change its price, and counts one more unit in it', () => {
        const source = sourceOf([complex(), listing(2)]);
        const { stays } = preview(source, { plan: joining(source) });
        expect(stays.priceFrom).toEqual({ price: 5000, currency: 'ARS' });
        expect(stays.groups.map(({ priceMinor, unitCount }) => [priceMinor, unitCount])).toEqual([
            [500_000, 3]
        ]);
    });

    it('counts only the calendars of the origins', () => {
        const counts = { ...listing(1).counts, calendars: 6, calendarExports: 6 };
        const source = sourceOf([
            complex({ counts }),
            listing(2, { counts: { ...counts, calendars: 1, calendarExports: 2 } })
        ]);
        expect(preview(source).moves).toMatchObject({ calendars: 1, calendarExports: 2 });
    });

    it.each<[string, Partial<BuildConversionPreviewInput>, string]>([
        ['there is a place', { maxUnits: 3 }, 'PUBLISHED'],
        ['the complex fills the cap', { maxUnits: 2 }, 'STORED'],
        ['the complex is over the cap', { maxUnits: 1 }, 'STORED'],
        ['another listing takes the place', { maxUnits: 3, unitsInUse: 1 }, 'STORED'],
        ['there is no cap', { maxUnits: UNLIMITED_LIMIT_VALUE, unitsInUse: 99 }, 'PUBLISHED']
    ])('AC-18.19: the new one is older, and when %s', (_case, cap, status) => {
        const source = sourceOf([complex(), listing(2, { firstPublishedAt: day(-900) })]);
        expect(statusesOf(source, cap)).toEqual([status]);
    });

    it('a stored unit of the complex does not come back with the merge', () => {
        const source = sourceOf([
            complex({ units: [existingUnit(41, 40), existingUnit(42, 40, { status: 'STORED' })] }),
            listing(2)
        ]);
        expect(statusesOf(source, { maxUnits: 2 })).toEqual(['PUBLISHED']);
        expect(statusesOf(source, { maxUnits: 1 })).toEqual(['STORED']);
    });

    it.each<[string, Partial<ConversionListing>, boolean, string]>([
        ['has everything', {}, false, 'PUBLISHED'],
        ['has no description', { description: '' }, false, 'STORED'],
        ['has no minimum stay', { policies: null }, false, 'STORED'],
        [
            'has no cover',
            { photos: [photo(uuid(103), { unitGroupId: uuid(40) })] },
            false,
            'STORED'
        ],
        [
            'has a cover nobody approved',
            { photos: [photo(uuid(101), { isFeatured: true, isApproved: false })] },
            false,
            'STORED'
        ],
        ['shares its address with a published one', {}, true, 'STORED']
    ])('in a complex without coverage that %s', (_case, change, isTargetAddressTaken, status) => {
        const units = [existingUnit(41, 40, { status: 'STORED' })];
        const hidden = complex({ publicationStatus: 'UNPUBLISHED_BY_BILLING', units, ...change });
        const source = { ...sourceOf([hidden, listing(2)]), isTargetAddressTaken };
        expect(statusesOf(source)).toEqual([status]);
        // What it lacks does not matter while guests see it.
        const shown = { ...source, listings: [complex(change), listing(2)] };
        expect(statusesOf(shown)).toEqual(['PUBLISHED']);
    });

    it('in a draft complex, or from a draft, the unit is a draft', () => {
        const draft = { publicationStatus: 'DRAFT' } as const;
        expect(statusesOf(sourceOf([complex(draft), listing(2)]))).toEqual(['DRAFT']);
        expect(statusesOf(sourceOf([complex(), listing(2, draft)]))).toEqual(['DRAFT']);
    });

    it('a published unit out of service sets no price', () => {
        const source = sourceOf([
            complex({ units: [existingUnit(41, 40, { outOfService: true })] }),
            listing(8)
        ]);
        expect(preview(source).stays.priceFrom).toEqual({ price: 8000, currency: 'ARS' });
    });
});

describe('the impediments', () => {
    const codesOf = (source: ConversionSource, plan = planOf(source)) =>
        findConversionImpediments({ source, plan }).map(({ code }) => code);

    it('a published origin cannot join a group that is missing data', () => {
        const source = sourceOf([
            complex({ groups: [existingGroup(40, { capacity: null })] }),
            listing(2)
        ]);
        expect(codesOf(source, joining(source))).toEqual(['GROUP_INCOMPLETE']);
        expect(codesOf(source)).toEqual([]);
        const noPhoto = sourceOf([complex({ photos: [] }), listing(2)]);
        expect(codesOf(noPhoto, joining(noPhoto))).toEqual(['GROUP_INCOMPLETE']);
    });

    it('the currency is the one of the complex, also when it shows no price', () => {
        const usd = { currency: 'USD' } as never;
        const source = sourceOf([
            complex({ price: null, groups: [existingGroup(40, usd)] }),
            listing(2)
        ]);
        expect(codesOf(source)).toEqual(['CONVERSION_CURRENCY_MISMATCH']);
    });
});
